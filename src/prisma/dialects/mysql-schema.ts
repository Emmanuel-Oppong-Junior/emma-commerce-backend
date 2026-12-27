import { createHash } from 'node:crypto';

/**
 * Turns the reference PostgreSQL schema (prisma/schema.prisma) into the MySQL/MariaDB schema (ADR-0018 §3). Pure:
 * schema text in, schema text out; scripts/generate-mysql-schema.ts writes and formats prisma/mysql/schema.prisma.
 * Throws MysqlSchemaError listing everything MySQL cannot express.
 */

const MAX_IDENTIFIER_LENGTH = 64;
const MAX_INDEX_KEY_BYTES = 3072;
const MAX_ROW_BYTES = 65_535;
// utf8mb4: up to 4 bytes per character
const BYTES_PER_CHAR = 4;
const DEFAULT_VARCHAR_LENGTH = 191;
const POSTGRES_ONLY_PREVIEW_FEATURES = new Set(['fullTextSearchPostgres', 'partialIndexes']);
const SCALAR_TYPES = new Set(['String', 'Int', 'BigInt', 'Float', 'Decimal', 'Boolean', 'DateTime', 'Json', 'Bytes']);
// Native types that mean the same on MySQL; any other @db attribute needs a decision, so it is refused.
const PORTABLE_NATIVE_TYPES = new Set(['VarChar', 'Decimal', 'Date']);
const SEARCH_VECTOR = { model: 'Product', field: 'searchVector' };

type StringSize = { varChar: number } | 'MediumText';

/**
 * Strings whose validated input does not fit the default MySQL type: keys longer than VARCHAR(191), text longer than
 * TEXT's 65,535 bytes.
 */
const STRING_SIZES: Readonly<Record<string, StringSize>> = {
  // class-validator's IsEmail accepts addresses up to 254 characters
  'User.email': { varChar: 254 },
  // CreatePaymentDto.idempotencyKey: MaxLength(255)
  'PaymentAttempt.idempotencyKey': { varChar: 255 },
  // "AREA:<region>|<town>|<area>" from town and area inputs of up to 100 characters each (220), with room for NFKD
  'ZoneArea.matchKey': { varChar: 255 },
  // "<street>|<city>": street up to 200, city up to 100 characters
  'CodBlacklistEntry.value': { varChar: 301 },
  // key=value per variant axis joined by "|": 50 attributes per type, keys up to 50, text values up to 200 characters
  'Variant.optionsKey': { varChar: 12_599 },
  // MAX_PAGE_BODY_LENGTH: 50,000 characters
  'ContentPage.body': 'MediumText',
};

export class MysqlSchemaError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`The schema cannot be expressed on MySQL:\n- ${problems.join('\n- ')}`);
    this.name = 'MysqlSchemaError';
  }
}

interface Attribute {
  name: string;
  args: string | null;
}

interface Field {
  line: number;
  name: string;
  type: string;
  list: boolean;
  optional: boolean;
  attributes: Attribute[];
}

interface IndexColumn {
  name: string;
  modifiers: string | null;
}

interface BlockIndex {
  line: number;
  kind: 'id' | 'unique' | 'index';
  columns: IndexColumn[];
  args: Map<string, string>;
}

interface Model {
  name: string;
  fields: Field[];
  indexes: BlockIndex[];
}

interface Schema {
  lines: string[];
  models: Model[];
  enums: Map<string, number>;
  blocks: { kind: string; name: string; start: number; end: number }[];
}

export function toMysqlSchema(postgresSchema: string): string {
  const schema = parse(postgresSchema);
  const problems: string[] = [];
  const output = [...schema.lines];
  const removedPartial: string[] = [];
  const removedPostgresOnly: string[] = [];

  for (const block of schema.blocks) {
    if (block.kind === 'generator') rewriteGenerator(output, block);
    if (block.kind === 'datasource') rewriteDatasource(output, block, problems);
  }

  for (const model of schema.models) {
    const keyColumns = keyColumnsOf(model, schema.models);
    const columns = new Map<string, Column>();
    checkIdentifiers(model, problems);

    for (const index of model.indexes) {
      const name = constraintName(model.name, index);
      if (index.args.has('where')) {
        removedPartial.push(name);
        removeWithDocComment(output, index.line);
      } else if (isPostgresOnly(index, model)) {
        removedPostgresOnly.push(name);
        removeWithDocComment(output, index.line);
      }
    }

    for (const field of model.fields) {
      const where = `${model.name}.${field.name}`;
      if (field.type.startsWith('Unsupported(')) {
        if (model.name === SEARCH_VECTOR.model && field.name === SEARCH_VECTOR.field) {
          replaceWithDocComment(output, field.line, [
            '  /// Search text of the product for the MySQL product search (ADR-0018 §8), kept by the application',
            '  searchText String? @db.MediumText',
          ]);
          columns.set('searchText', { bytes: 12, indexable: false });
        } else {
          problems.push(`${where}: no MySQL type for ${field.type}`);
        }
        continue;
      }
      if (!isScalarOrEnum(field.type, schema)) {
        checkReferentialActions(field, where, problems);
        addConstraintNames(model, field, output, withKeysNotCascadingOnUpdate(field.attributes));
        continue;
      }
      if (field.list) {
        output[field.line] = renderField(field, 'Json', false, true, withoutAttribute(field.attributes, 'default'));
        columns.set(field.name, { bytes: 12, indexable: false });
        continue;
      }
      checkNativeType(field, where, problems);
      const sized = sizeField(field, where, keyColumns.has(field.name), problems);
      if (sized) output[field.line] = renderField(field, field.type, field.list, field.optional, sized);
      addConstraintNames(model, field, output, sized ?? field.attributes);
      columns.set(field.name, columnOf(field, sized ?? field.attributes, schema));
    }

    checkRowSize(model, columns, problems);
    for (const index of model.indexes) {
      if (index.args.has('where') || isPostgresOnly(index, model)) continue;
      checkIndex(model, index.columns, columns, problems);
      if (index.kind !== 'id' && !index.args.has('map')) {
        const long = shortenedName(defaultIndexName(model.name, index));
        if (long) output[index.line] = output[index.line].replace(/\)\s*$/, `, map: "${long}")`);
      }
    }
    for (const field of model.fields) {
      if (hasAttribute(field.attributes, 'unique') || hasAttribute(field.attributes, 'id')) {
        checkIndex(model, [{ name: field.name, modifiers: null }], columns, problems);
      }
    }
  }

  if (problems.length > 0) throw new MysqlSchemaError(problems);

  const body = output
    .slice(firstBlockLine(schema))
    .filter((line) => line !== REMOVED)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n\n(\s*\})/g, '\n$1')
    .trimEnd();
  return `${header(removedPartial, removedPostgresOnly)}\n${body}\n\n${TRANSACTION_LOCK_MODEL}\n`;
}

const TRANSACTION_LOCK_MODEL = [
  '/// MySQL only (ADR-0018 §7): rows 0-4095, inserted by the MySQL baseline migration. A transaction lock takes the row',
  "/// its key hashes to FOR UPDATE (src/prisma/dialects/transaction-locks.ts), held until commit like PostgreSQL's",
  '/// pg_advisory_xact_lock.',
  'model TransactionLock {',
  '  id Int @id',
  '}',
].join('\n');

function header(partial: string[], postgresOnly: string[]): string {
  const list = (names: string[]) => [...names].sort().map((name) => `//   ${name}`);
  return [
    '// Generated from prisma/schema.prisma by `npm run schema:mysql` (src/prisma/dialects/mysql-schema.ts). Do not edit.',
    '//',
    '// Relations get onUpdate: Restrict, so the MySQL migrations can keep the CHECK constraints on foreign key columns.',
    '//',
    '// Partial unique indexes of prisma/schema.prisma, left for the MySQL migrations to emulate (ADR-0018 §5):',
    ...list(partial),
    '// PostgreSQL-only indexes left out (GIN: trigram, JSON path, full text):',
    ...list(postgresOnly),
    '',
  ].join('\n');
}

const REMOVED = '\u0000removed';

function parse(text: string): Schema {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const schema: Schema = { lines, models: [], enums: new Map(), blocks: [] };
  let open: { kind: string; name: string; start: number } | null = null;
  let model: Model | null = null;

  lines.forEach((line, number) => {
    const start = /^(model|enum|generator|datasource|view|type)\s+(\w+)\s*\{\s*$/.exec(line);
    if (start) {
      open = { kind: start[1], name: start[2], start: number };
      if (start[1] === 'model') model = { name: start[2], fields: [], indexes: [] };
      if (start[1] === 'enum') schema.enums.set(start[2], 0);
      return;
    }
    if (!open) return;
    if (/^\}\s*$/.test(line)) {
      schema.blocks.push({ ...open, end: number });
      if (model) schema.models.push(model);
      open = null;
      model = null;
      return;
    }
    const content = line.trim();
    if (content === '' || content.startsWith('//')) return;
    if (open.kind === 'enum') {
      schema.enums.set(open.name, (schema.enums.get(open.name) ?? 0) + 1);
      return;
    }
    if (!model) return;
    if (content.startsWith('@@')) {
      const index = parseBlockAttribute(content, number);
      if (index) model.indexes.push(index);
      return;
    }
    const field = /^(\w+)\s+([\w.]+(?:\("[^"]*"\))?)(\[\])?(\?)?\s*(.*)$/.exec(content);
    if (!field) throw new MysqlSchemaError([`line ${number + 1}: cannot read "${content}"`]);
    model.fields.push({
      line: number,
      name: field[1],
      type: field[2],
      list: field[3] === '[]',
      optional: field[4] === '?',
      attributes: parseAttributes(field[5], number),
    });
  });
  return schema;
}

function parseBlockAttribute(content: string, line: number): BlockIndex | null {
  const match = /^@@(id|unique|index)\((.*)\)$/.exec(content);
  if (!match) return null;
  const [first, ...rest] = splitTopLevel(match[2]);
  const args = new Map<string, string>();
  for (const part of rest) {
    const named = /^(\w+)\s*:\s*([\s\S]*)$/.exec(part);
    if (named) args.set(named[1], named[2]);
  }
  const columns = splitTopLevel(
    first
      .trim()
      .replace(/^fields:\s*/, '')
      .slice(1, -1),
  ).map((column) => {
    const parsed = /^(\w+)(\(([\s\S]*)\))?$/.exec(column.trim());
    if (!parsed) throw new MysqlSchemaError([`line ${line + 1}: cannot read index column "${column}"`]);
    return { name: parsed[1], modifiers: parsed[3] ?? null };
  });
  return { line, kind: match[1] as BlockIndex['kind'], columns, args };
}

function parseAttributes(text: string, line: number): Attribute[] {
  const attributes: Attribute[] = [];
  let position = 0;
  while (position < text.length) {
    if (/\s/.test(text[position])) {
      position++;
      continue;
    }
    if (text.startsWith('//', position)) break;
    const name = /^@([\w.]+)/.exec(text.slice(position));
    if (!name) throw new MysqlSchemaError([`line ${line + 1}: cannot read attributes "${text}"`]);
    position += name[0].length;
    let args: string | null = null;
    if (text[position] === '(') {
      const end = closingParenthesis(text, position);
      args = text.slice(position + 1, end);
      position = end + 1;
    }
    attributes.push({ name: name[1], args });
  }
  return attributes;
}

function closingParenthesis(text: string, open: number): number {
  let depth = 0;
  for (let position = open; position < text.length; position++) {
    const char = text[position];
    if (char === '"') position = closingQuote(text, position);
    else if (char === '(' || char === '[') depth++;
    else if (char === ')' || char === ']') {
      depth--;
      if (depth === 0) return position;
    }
  }
  throw new MysqlSchemaError([`unbalanced parentheses in "${text}"`]);
}

function closingQuote(text: string, open: number): number {
  for (let position = open + 1; position < text.length; position++) {
    if (text[position] === '\\') position++;
    else if (text[position] === '"') return position;
  }
  throw new MysqlSchemaError([`unterminated string in "${text}"`]);
}

function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let position = 0; position < text.length; position++) {
    const char = text[position];
    if (char === '"') position = closingQuote(text, position);
    else if (char === '(' || char === '[') depth++;
    else if (char === ')' || char === ']') depth--;
    else if (char === ',' && depth === 0) {
      parts.push(text.slice(start, position).trim());
      start = position + 1;
    }
  }
  const last = text.slice(start).trim();
  if (last !== '') parts.push(last);
  return parts;
}

function rewriteGenerator(output: string[], block: { start: number; end: number }): void {
  for (let line = block.start + 1; line < block.end; line++) {
    const features = /^(\s*previewFeatures\s*=\s*)\[(.*)\]\s*$/.exec(output[line]);
    if (features) {
      const kept = splitTopLevel(features[2]).filter(
        (feature) => !POSTGRES_ONLY_PREVIEW_FEATURES.has(JSON.parse(feature)),
      );
      output[line] = kept.length > 0 ? `${features[1]}[${kept.join(', ')}]` : REMOVED;
    }
    // The MySQL schema lives one folder deeper (prisma/mysql/), and the client goes to the same place.
    const target = /^(\s*output\s*=\s*)"(\.\.?\/[^"]*)"\s*$/.exec(output[line]);
    if (target) output[line] = `${target[1]}"../${target[2].replace(/^\.\//, '')}"`;
  }
}

function rewriteDatasource(output: string[], block: { start: number; end: number }, problems: string[]): void {
  for (let line = block.start + 1; line < block.end; line++) {
    const provider = /^(\s*provider\s*=\s*)"(\w+)"\s*$/.exec(output[line]);
    if (!provider) continue;
    if (provider[2] !== 'postgresql') problems.push(`datasource provider is "${provider[2]}", expected "postgresql"`);
    output[line] = `${provider[1]}"mysql"`;
  }
}

/** Columns MySQL must index, so they stay VARCHAR: ids, unique and index columns, relation keys, literal defaults. */
function keyColumnsOf(model: Model, models: Model[]): Set<string> {
  const keys = new Set<string>();
  for (const index of model.indexes) {
    if (isPostgresOnly(index, model)) continue;
    for (const column of index.columns) keys.add(column.name);
  }
  for (const field of model.fields) {
    if (hasAttribute(field.attributes, 'id') || hasAttribute(field.attributes, 'unique')) keys.add(field.name);
    // MySQL 8 refuses a literal default on TEXT
    if (field.type === 'String' && /^"/.test(attributeArgs(field.attributes, 'default') ?? '')) keys.add(field.name);
    const relation = attributeArgs(field.attributes, 'relation');
    if (relation) for (const name of relationColumns(relation, 'fields')) keys.add(name);
  }
  for (const other of models) {
    for (const field of other.fields) {
      const relation = attributeArgs(field.attributes, 'relation');
      if (relation && field.type === model.name) {
        for (const name of relationColumns(relation, 'references')) keys.add(name);
      }
    }
  }
  return keys;
}

function relationColumns(args: string, name: 'fields' | 'references'): string[] {
  const list = splitTopLevel(args)
    .map((part) => new RegExp(`^${name}\\s*:\\s*\\[(.*)\\]$`).exec(part))
    .find(Boolean);
  return list ? splitTopLevel(list[1]) : [];
}

function isPostgresOnly(index: BlockIndex, model: Model): boolean {
  const type = index.args.get('type');
  return (
    (type !== undefined && type !== 'BTree') ||
    index.columns.some(
      (column) =>
        /\bops\s*:/.test(column.modifiers ?? '') ||
        model.fields.some((field) => field.name === column.name && field.type.startsWith('Unsupported(')),
    )
  );
}

function isScalarOrEnum(type: string, schema: Schema): boolean {
  return SCALAR_TYPES.has(type) || schema.enums.has(type);
}

/** Table, column and explicitly mapped constraint names within MySQL's 64 characters. */
function checkIdentifiers(model: Model, problems: string[]): void {
  const mapped = [
    ...model.indexes.map((index) => index.args.get('map')),
    ...model.fields.flatMap((field) =>
      field.attributes.map((attribute) => /\bmap\s*:\s*("[^"]*")/.exec(attribute.args ?? '')?.[1]),
    ),
  ].flatMap((map) => (map ? [JSON.parse(map) as string] : []));
  for (const name of [model.name, ...model.fields.map((field) => field.name), ...mapped]) {
    if (name.length > MAX_IDENTIFIER_LENGTH) {
      problems.push(`${model.name}: "${name}" is longer than MySQL's ${MAX_IDENTIFIER_LENGTH} characters`);
    }
  }
}

function checkReferentialActions(field: Field, where: string, problems: string[]): void {
  const relation = attributeArgs(field.attributes, 'relation');
  if (!relation) return;
  for (const part of splitTopLevel(relation)) {
    const action = /^(onDelete|onUpdate)\s*:\s*(\w+)$/.exec(part);
    // InnoDB parses SET DEFAULT but refuses to create the foreign key
    if (action?.[2] === 'SetDefault') problems.push(`${where}: MySQL (InnoDB) cannot do ${action[1]}: SetDefault`);
  }
}

function checkNativeType(field: Field, where: string, problems: string[]): void {
  for (const attribute of field.attributes) {
    const native = /^db\.(\w+)$/.exec(attribute.name);
    if (native && !PORTABLE_NATIVE_TYPES.has(native[1]) && !(native[1] === 'Text' && field.type === 'String')) {
      problems.push(`${where}: no MySQL mapping chosen for @db.${native[1]}`);
    }
  }
}

/** The field's attributes with its MySQL string type, or null when they stay as they are. */
function sizeField(field: Field, where: string, isKey: boolean, problems: string[]): Attribute[] | null {
  if (field.type !== 'String') return null;
  const native = field.attributes.find((attribute) => attribute.name.startsWith('db.'));
  const size = STRING_SIZES[where];
  if (native?.name === 'db.VarChar') {
    if (size) problems.push(`${where}: has @db.VarChar(${native.args}) and a STRING_SIZES entry; keep one`);
    return null;
  }
  if (native?.name === 'db.Text') {
    if (isKey) problems.push(`${where}: an indexed column cannot be TEXT on MySQL`);
    return withNativeType(field.attributes, 'db.MediumText', null);
  }
  if (isKey) {
    if (size === 'MediumText') problems.push(`${where}: an indexed column cannot be MEDIUMTEXT on MySQL`);
    return size && size !== 'MediumText' ? withNativeType(field.attributes, 'db.VarChar', String(size.varChar)) : null;
  }
  if (size && size !== 'MediumText')
    problems.push(`${where}: STRING_SIZES gives a VARCHAR to a column that is not a key`);
  return withNativeType(field.attributes, size === 'MediumText' ? 'db.MediumText' : 'db.Text', null);
}

function withNativeType(attributes: Attribute[], name: string, args: string | null): Attribute[] {
  return [...attributes.filter((attribute) => !attribute.name.startsWith('db.')), { name, args }];
}

function withoutAttribute(attributes: Attribute[], name: string): Attribute[] {
  return attributes.filter((attribute) => attribute.name !== name);
}

function hasAttribute(attributes: Attribute[], name: string): boolean {
  return attributes.some((attribute) => attribute.name === name);
}

function attributeArgs(attributes: Attribute[], name: string): string | null {
  return attributes.find((attribute) => attribute.name === name)?.args ?? null;
}

function renderField(field: Field, type: string, list: boolean, optional: boolean, attributes: Attribute[]): string {
  const rendered = attributes.map((attribute) =>
    attribute.args === null ? `@${attribute.name}` : `@${attribute.name}(${attribute.args})`,
  );
  return `  ${[`${field.name} ${type}${list ? '[]' : ''}${optional ? '?' : ''}`, ...rendered].join(' ')}`;
}

/**
 * A foreign key that cascades updates (Prisma's default) or sets null on delete writes its columns, and MySQL and
 * MariaDB refuse a CHECK constraint on such a column. Ids never change, so on MySQL keys do not cascade on update.
 */
function withKeysNotCascadingOnUpdate(attributes: Attribute[]): Attribute[] {
  return attributes.map((attribute) => {
    if (attribute.name !== 'relation' || !attribute.args) return attribute;
    const parts = splitTopLevel(attribute.args);
    const owning = relationColumns(attribute.args, 'fields').length > 0;
    if (!owning || parts.some((part) => /^onUpdate\s*:/.test(part))) return attribute;
    return { ...attribute, args: [...parts, 'onUpdate: Restrict'].join(', ') };
  });
}

/** Explicit names for a field's unique index and foreign key when Prisma's default would pass 64 characters. */
function addConstraintNames(model: Model, field: Field, output: string[], attributes: Attribute[]): void {
  let changed = JSON.stringify(attributes) !== JSON.stringify(field.attributes);
  const named = attributes.map((attribute) => {
    if (attribute.name === 'unique' && !/\bmap\s*:/.test(attribute.args ?? '')) {
      const name = shortenedName(`${model.name}_${field.name}_key`);
      if (name) {
        changed = true;
        return { ...attribute, args: [attribute.args, `map: "${name}"`].filter(Boolean).join(', ') };
      }
    }
    if (attribute.name === 'relation' && attribute.args && !/\bmap\s*:/.test(attribute.args)) {
      const columns = relationColumns(attribute.args, 'fields');
      const name = columns.length > 0 ? shortenedName(`${model.name}_${columns.join('_')}_fkey`) : null;
      if (name) {
        changed = true;
        return { ...attribute, args: `${attribute.args}, map: "${name}"` };
      }
    }
    return attribute;
  });
  if (changed) output[field.line] = renderField(field, field.type, field.list, field.optional, named);
}

function defaultIndexName(model: string, index: BlockIndex): string {
  return `${model}_${index.columns.map((column) => column.name).join('_')}_${index.kind === 'unique' ? 'key' : 'idx'}`;
}

function constraintName(model: string, index: BlockIndex): string {
  const map = index.args.get('map');
  return map ? JSON.parse(map) : defaultIndexName(model, index);
}

/** A deterministic name within MySQL's 64 characters, or null when the full name already fits. */
function shortenedName(name: string): string | null {
  if (name.length <= MAX_IDENTIFIER_LENGTH) return null;
  const suffix = /_(key|idx|fkey)$/.exec(name)?.[0] ?? '';
  const hash = createHash('sha256').update(name).digest('hex').slice(0, 8);
  return `${name.slice(0, MAX_IDENTIFIER_LENGTH - suffix.length - hash.length - 1)}_${hash}${suffix}`;
}

interface Column {
  /** In an index key, and towards the row-size limit (TEXT, JSON and BLOB count their 12-byte pointer there) */
  bytes: number;
  indexable: boolean;
}

/** What a column takes on MySQL with utf8mb4 strings. */
function columnOf(field: Field, attributes: Attribute[], schema: Schema): Column {
  const native = attributes.find((attribute) => attribute.name.startsWith('db.'));
  switch (field.type) {
    case 'String':
      if (native?.name === 'db.VarChar') return { bytes: Number(native.args) * BYTES_PER_CHAR, indexable: true };
      if (native?.name === 'db.Text' || native?.name === 'db.MediumText') return { bytes: 12, indexable: false };
      return { bytes: DEFAULT_VARCHAR_LENGTH * BYTES_PER_CHAR, indexable: true };
    case 'Int':
      return { bytes: 4, indexable: true };
    case 'BigInt':
    case 'Float':
      return { bytes: 8, indexable: true };
    case 'Boolean':
      return { bytes: 1, indexable: true };
    case 'DateTime':
      return { bytes: native?.name === 'db.Date' ? 3 : 7, indexable: true };
    case 'Decimal':
      return { bytes: decimalBytes(native?.args ?? '65, 30'), indexable: true };
    case 'Json':
    case 'Bytes':
      return { bytes: 12, indexable: false };
    default:
      return { bytes: schema.enums.has(field.type) ? 2 : 0, indexable: true };
  }
}

function decimalBytes(args: string): number {
  const [precision, scale] = args.split(',').map((part) => Number(part.trim()));
  const digits = (count: number) => Math.floor(count / 9) * 4 + [0, 1, 1, 2, 2, 3, 3, 4, 4][count % 9];
  return digits(precision - scale) + digits(scale);
}

function checkIndex(model: Model, indexed: IndexColumn[], columns: Map<string, Column>, problems: string[]): void {
  const names = indexed.map((column) => column.name).join(', ');
  const unindexable = indexed.filter((column) => columns.get(column.name)?.indexable === false);
  if (unindexable.length > 0) {
    problems.push(`${model.name}(${names}): MySQL cannot index ${unindexable.map((column) => column.name).join(', ')}`);
  }
  const total = indexed.reduce((sum, column) => sum + (columns.get(column.name)?.bytes ?? 0), 0);
  if (total > MAX_INDEX_KEY_BYTES) {
    problems.push(`${model.name}(${names}): index key of ${total} bytes, over InnoDB's ${MAX_INDEX_KEY_BYTES}`);
  }
}

function checkRowSize(model: Model, columns: Map<string, Column>, problems: string[]): void {
  // 2 bytes per column cover VARCHAR length prefixes and NULL flags
  const total = [...columns.values()].reduce((sum, column) => sum + column.bytes + 2, 0);
  if (total > MAX_ROW_BYTES)
    problems.push(`${model.name}: rows of up to ${total} bytes, over MySQL's ${MAX_ROW_BYTES}`);
}

function removeWithDocComment(output: string[], line: number): void {
  output[line] = REMOVED;
  for (let above = line - 1; above >= 0 && /^\s*\/\/\//.test(output[above]); above--) output[above] = REMOVED;
}

function replaceWithDocComment(output: string[], line: number, replacement: string[]): void {
  removeWithDocComment(output, line);
  output[line] = replacement.join('\n');
}

function firstBlockLine(schema: Schema): number {
  const first = Math.min(...schema.blocks.map((block) => block.start));
  let line = first;
  while (line > 0 && /^\s*\/\/\//.test(schema.lines[line - 1])) line--;
  return line;
}
