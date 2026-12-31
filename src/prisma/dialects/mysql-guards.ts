/**
 * The MySQL guard triggers of prisma/mysql/guards.sql (ADR-0018 §6), read from the file and compared with what a
 * database holds. Pure: the installer (src/prisma/mysql/install-guards.ts), the drift check and the e2e setup gather
 * information_schema.TRIGGERS themselves.
 */

export const GUARDS_FILE = 'prisma/mysql/guards.sql';

/** The database's triggers, as guardsState compares them (MySQL and MariaDB). */
export const INSTALLED_TRIGGERS_SQL =
  'SELECT TRIGGER_NAME AS name, EVENT_OBJECT_TABLE AS `table`, ACTION_TIMING AS timing, ' +
  'EVENT_MANIPULATION AS event, ACTION_STATEMENT AS body FROM information_schema.TRIGGERS ' +
  'WHERE TRIGGER_SCHEMA = DATABASE()';

export type TriggerTiming = 'BEFORE' | 'AFTER';
export type TriggerEvent = 'INSERT' | 'UPDATE' | 'DELETE';

/** A trigger as the file defines it, or as information_schema.TRIGGERS shows it (body = ACTION_STATEMENT). */
export interface GuardTrigger {
  name: string;
  table: string;
  timing: TriggerTiming;
  event: TriggerEvent;
  body: string;
}

export interface GuardsFile {
  /** Every statement, in order, as the mysql client would send it (without its delimiter). */
  statements: string[];
  triggers: GuardTrigger[];
}

/** Whether a database holds the file's guards: all of them as written, none, or some (or others), which is drift. */
export interface GuardsState {
  state: 'installed' | 'missing' | 'partial';
  /** What differs, one sentence each; empty when installed, or missing without stray triggers. */
  problems: string[];
}

const CREATE_TRIGGER =
  /^CREATE\s+TRIGGER\s+`(\w+)`\s+(BEFORE|AFTER)\s+(INSERT|UPDATE|DELETE)\s+ON\s+`(\w+)`\s+FOR\s+EACH\s+ROW\s+([\s\S]+)$/i;

/** Splits the file as the mysql client does: statements end with the delimiter, which DELIMITER lines change. */
export function parseGuards(sql: string): GuardsFile {
  const statements: string[] = [];
  let delimiter = ';';
  let buffer: string[] = [];
  for (const line of sql.split(/\r?\n/)) {
    const directive = /^\s*DELIMITER\s+(\S+)\s*$/i.exec(line);
    if (directive) {
      delimiter = directive[1];
      continue;
    }
    buffer.push(line);
    if (!isComment(line) && line.trimEnd().endsWith(delimiter)) {
      const statement = withoutComments(buffer.join('\n')).trim();
      statements.push(statement.slice(0, -delimiter.length).trim());
      buffer = [];
    }
  }
  if (withoutComments(buffer.join('\n')).trim() !== '') {
    throw new Error(`${GUARDS_FILE} ends with a statement that has no delimiter`);
  }
  const triggers = statements.flatMap((statement) => {
    const match = CREATE_TRIGGER.exec(statement);
    if (!match) {
      if (/^CREATE\b/i.test(statement)) throw new Error(`Cannot read the trigger statement: ${statement.slice(0, 80)}`);
      return [];
    }
    const [, name, timing, event, table, body] = match;
    return [
      { name, table, timing: timing.toUpperCase(), event: event.toUpperCase(), body: body.trim() } as GuardTrigger,
    ];
  });
  return { statements, triggers };
}

/**
 * Compares a database's triggers with the file's: names, tables, events and bodies (whitespace and comments aside).
 * The state is that of the file's guards; a trigger the file does not define is a problem in any state.
 */
export function guardsState(file: GuardsFile, installed: readonly GuardTrigger[]): GuardsState {
  const found = new Map(installed.map((trigger) => [trigger.name, trigger]));
  const expected = new Set(file.triggers.map((trigger) => trigger.name));
  const missing = file.triggers.filter((trigger) => !found.has(trigger.name));
  const different = file.triggers.filter((trigger) => {
    const actual = found.get(trigger.name);
    return actual !== undefined && definition(actual) !== definition(trigger);
  });
  const strays = installed
    .filter((trigger) => !expected.has(trigger.name))
    .map((trigger) => `trigger ${trigger.name} on ${trigger.table} is in the database, not in ${GUARDS_FILE}`);
  if (missing.length === file.triggers.length) return { state: 'missing', problems: strays };
  if (missing.length === 0 && different.length === 0) return { state: 'installed', problems: strays };
  return {
    state: 'partial',
    problems: [
      ...missing.map(({ name }) => `trigger ${name} of ${GUARDS_FILE} is not in the database`),
      ...different.map(({ name }) => `trigger ${name} differs from ${GUARDS_FILE}`),
      ...strays,
    ],
  };
}

function definition(trigger: GuardTrigger): string {
  const body = withoutComments(trigger.body).replace(/\s+/g, ' ').trim();
  return [trigger.table, trigger.timing.toUpperCase(), trigger.event.toUpperCase(), body].join(' ');
}

function isComment(line: string): boolean {
  return /^\s*--(\s|$)/.test(line);
}

/** Drops `-- ` comments that start a line; the file keeps comments out of strings. */
function withoutComments(text: string): string {
  return text
    .split('\n')
    .filter((line) => !isComment(line))
    .join('\n');
}
