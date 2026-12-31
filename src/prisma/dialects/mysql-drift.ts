/**
 * Drift of a database migrated with prisma/mysql/migrations from prisma/mysql/schema.prisma (ADR-0018 §5). Pure:
 * src/prisma/mysql/drift-check.ts gathers Prisma's diff and information_schema, this names every difference that
 * prisma/mysql/emulation.json does not explain, and every listed object the database lacks.
 */

/** What the MySQL migrations create that Prisma cannot model, as prisma/mysql/emulation.json lists it. */
export interface MysqlEmulation {
  binaryCollation: string;
  caseInsensitiveCollation: string;
  caseInsensitiveColumns: TableNames;
  generatedColumns: TableNames;
  uniqueIndexes: TableNames;
  fulltextIndexes: TableNames;
  checkConstraints: TableNames;
  transactionLockRows: number;
}

/** Names per table. */
export type TableNames = Readonly<Record<string, readonly string[]>>;

/** What information_schema shows of the database, beyond what Prisma compares. */
export interface MysqlCatalog {
  databaseCollation: string;
  tables: readonly { table: string; collation: string }[];
  /** Every column; collation null for those without one (numbers, dates, MySQL's JSON) */
  columns: readonly { table: string; column: string; collation: string | null; generated: boolean }[];
  indexes: readonly { table: string; name: string; unique: boolean; type: string }[];
  checks: readonly { table: string; name: string; clause: string }[];
  transactionLocks: { rows: number; minId: number | null; maxId: number | null };
}

// Prisma's own table, created and kept by Prisma Migrate
const MIGRATIONS_TABLE = '_prisma_migrations';
const MAX_STATEMENT_IN_REPORT = 200;

export function parseEmulation(value: unknown): MysqlEmulation {
  const file = record(value, 'the emulation list');
  const emulation: MysqlEmulation = {
    binaryCollation: text(file.binaryCollation, 'binaryCollation'),
    caseInsensitiveCollation: text(file.caseInsensitiveCollation, 'caseInsensitiveCollation'),
    caseInsensitiveColumns: tableNames(file.caseInsensitiveColumns, 'caseInsensitiveColumns'),
    generatedColumns: tableNames(file.generatedColumns, 'generatedColumns'),
    uniqueIndexes: tableNames(file.uniqueIndexes, 'uniqueIndexes'),
    fulltextIndexes: tableNames(file.fulltextIndexes, 'fulltextIndexes'),
    checkConstraints: tableNames(file.checkConstraints, 'checkConstraints'),
    transactionLockRows: Number(file.transactionLockRows),
  };
  if (!Number.isInteger(emulation.transactionLockRows) || emulation.transactionLockRows < 1) {
    throw new Error(`transactionLockRows must be a positive integer, got ${String(file.transactionLockRows)}`);
  }
  return emulation;
}

/** Every difference, as a sentence; none means no drift. */
export function mysqlDrift(prismaDiff: string, catalog: MysqlCatalog, emulation: MysqlEmulation): string[] {
  return [
    ...prismaDifferences(prismaDiff, emulation),
    ...collationDifferences(catalog, emulation),
    ...indexDifferences(catalog, emulation),
    ...generatedColumnDifferences(catalog, emulation),
    ...checkDifferences(catalog, emulation),
    ...transactionLockDifferences(catalog, emulation),
  ];
}

/**
 * Prisma's diff from the database to the schema drops what it cannot model. Only the listed indexes and generated
 * columns may appear there, and each must: anything else is drift, a missing one is not in the database.
 */
function prismaDifferences(script: string, emulation: MysqlEmulation): string[] {
  const problems: string[] = [];
  const indexes = new Set([...pairs(emulation.uniqueIndexes), ...pairs(emulation.fulltextIndexes)]);
  const columns = new Set(pairs(emulation.generatedColumns));
  const droppedIndexes = new Set<string>();
  const droppedColumns = new Set<string>();

  for (const statement of statements(script)) {
    const index = /^DROP INDEX `(\w+)` ON `(\w+)`$/.exec(statement);
    const alter = /^ALTER TABLE `(\w+)` (DROP COLUMN `\w+`(?:,\s*DROP COLUMN `\w+`)*)$/.exec(statement);
    if (index && indexes.has(`${index[2]}.${index[1]}`)) {
      droppedIndexes.add(`${index[2]}.${index[1]}`);
    } else if (alter && [...alter[2].matchAll(/`(\w+)`/g)].every((column) => columns.has(`${alter[1]}.${column[1]}`))) {
      for (const column of alter[2].matchAll(/`(\w+)`/g)) droppedColumns.add(`${alter[1]}.${column[1]}`);
    } else {
      problems.push(`Prisma reports a difference the emulation list does not explain: ${shortened(statement)}`);
    }
  }
  for (const index of indexes) {
    if (!droppedIndexes.has(index)) problems.push(`index ${index} is in the emulation list, not in the database`);
  }
  for (const column of columns) {
    if (!droppedColumns.has(column)) problems.push(`column ${column} is in the emulation list, not in the database`);
  }
  return problems;
}

/** Binary collation everywhere (comparisons and unique keys like PostgreSQL's), except the listed columns. */
function collationDifferences(catalog: MysqlCatalog, emulation: MysqlEmulation): string[] {
  const { binaryCollation, caseInsensitiveCollation } = emulation;
  const problems: string[] = [];
  if (catalog.databaseCollation !== binaryCollation) {
    problems.push(`the database's default collation is ${catalog.databaseCollation}, expected ${binaryCollation}`);
  }
  for (const { table, collation } of catalog.tables) {
    if (table !== MIGRATIONS_TABLE && collation !== binaryCollation) {
      problems.push(`table ${table} has collation ${collation}, expected ${binaryCollation}`);
    }
  }
  const caseInsensitive = new Set(pairs(emulation.caseInsensitiveColumns));
  const seen = new Set<string>();
  for (const { table, column, collation } of catalog.columns) {
    if (table === MIGRATIONS_TABLE || collation === null) continue;
    const name = `${table}.${column}`;
    seen.add(name);
    const expected = caseInsensitive.has(name) ? caseInsensitiveCollation : binaryCollation;
    if (collation !== expected) problems.push(`column ${name} has collation ${collation}, expected ${expected}`);
  }
  for (const name of caseInsensitive) {
    if (!seen.has(name))
      problems.push(`column ${name} is listed as case-insensitive, not a text column in the database`);
  }
  return problems;
}

function indexDifferences(catalog: MysqlCatalog, emulation: MysqlEmulation): string[] {
  const problems: string[] = [];
  const byName = new Map(catalog.indexes.map((index) => [`${index.table}.${index.name}`, index]));
  for (const name of pairs(emulation.uniqueIndexes)) {
    const index = byName.get(name);
    if (index && !index.unique) problems.push(`index ${name} is listed as unique, the database's is not`);
  }
  for (const name of pairs(emulation.fulltextIndexes)) {
    const index = byName.get(name);
    if (index && index.type !== 'FULLTEXT')
      problems.push(`index ${name} is listed as FULLTEXT, the database's is ${index.type}`);
  }
  return problems;
}

function generatedColumnDifferences(catalog: MysqlCatalog, emulation: MysqlEmulation): string[] {
  const generated = new Set(
    catalog.columns.filter((column) => column.generated).map(({ table, column }) => `${table}.${column}`),
  );
  const listed = new Set(pairs(emulation.generatedColumns));
  const known = new Set(catalog.columns.map(({ table, column }) => `${table}.${column}`));
  return [
    ...[...listed]
      .filter((name) => known.has(name) && !generated.has(name))
      .map((name) => `column ${name} is listed as generated, the database's is not`),
    ...[...generated]
      .filter((name) => !listed.has(name))
      .map((name) => `column ${name} is generated but not in the emulation list`),
  ];
}

/** MariaDB adds a json_valid CHECK named after each JSON column (its JSON type is LONGTEXT): not ours to list. */
function checkDifferences(catalog: MysqlCatalog, emulation: MysqlEmulation): string[] {
  const actual = new Set(
    catalog.checks
      .filter((check) => check.table !== MIGRATIONS_TABLE && !isMariaDbJsonCheck(check))
      .map(({ table, name }) => `${table}.${name}`),
  );
  const listed = new Set(pairs(emulation.checkConstraints));
  return [
    ...[...actual]
      .filter((name) => !listed.has(name))
      .map((name) => `CHECK constraint ${name} is in the database, not in the emulation list`),
    ...[...listed]
      .filter((name) => !actual.has(name))
      .map((name) => `CHECK constraint ${name} is in the emulation list, not in the database`),
  ];
}

/** MariaDB prints the column in the session's quotes: backticks, or double quotes under ANSI_QUOTES. */
function isMariaDbJsonCheck(check: { name: string; clause: string }): boolean {
  const column = /^json_valid\((?:`(\w+)`|"(\w+)")\)$/.exec(check.clause.replace(/\s+/g, ''));
  return column !== null && (column[1] ?? column[2]) === check.name;
}

function transactionLockDifferences(catalog: MysqlCatalog, emulation: MysqlEmulation): string[] {
  const { rows, minId, maxId } = catalog.transactionLocks;
  const expected = emulation.transactionLockRows;
  if (rows === expected && minId === 0 && maxId === expected - 1) return [];
  return [
    `TransactionLock has ${rows} rows with ids ${minId ?? '-'} to ${maxId ?? '-'}, ` +
      `expected ${expected} rows with ids 0 to ${expected - 1}`,
  ];
}

function statements(script: string): string[] {
  return script
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(/;\s*(?:\n|$)/)
    .map((statement) => statement.trim().replace(/\s+/g, ' '))
    .filter((statement) => statement !== '');
}

function pairs(names: TableNames): string[] {
  return Object.entries(names).flatMap(([table, list]) => list.map((name) => `${table}.${name}`));
}

function shortened(statement: string): string {
  return statement.length > MAX_STATEMENT_IN_REPORT ? `${statement.slice(0, MAX_STATEMENT_IN_REPORT)}...` : statement;
}

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${what} is not an object`);
  return value as Record<string, unknown>;
}

function text(value: unknown, what: string): string {
  if (typeof value !== 'string' || value === '') throw new Error(`${what} must be a non-empty string`);
  return value;
}

function tableNames(value: unknown, what: string): TableNames {
  const entries = Object.entries(record(value, what));
  for (const [table, names] of entries) {
    if (!Array.isArray(names) || !names.every((name) => typeof name === 'string' && /^\w+$/.test(name))) {
      throw new Error(`${what}.${table} must be a list of names`);
    }
  }
  return Object.fromEntries(entries) as TableNames;
}
