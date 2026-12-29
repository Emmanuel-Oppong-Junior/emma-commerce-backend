import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Prisma } from '../../generated/prisma/client';
import { GUARDS_FILE, GuardTrigger, guardsState, parseGuards } from './mysql-guards';

const ROOT = join(__dirname, '../../..');
const guards = parseGuards(readFileSync(join(ROOT, GUARDS_FILE), 'utf8'));

/** Every trigger the PostgreSQL migrations create by name (the catalogue purge loop names its own). */
function postgresTriggers(): Set<string> {
  const migrations = join(ROOT, 'prisma/migrations');
  const names = new Set<string>();
  for (const migration of readdirSync(migrations, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
    const sql = readFileSync(join(migrations, migration.name, 'migration.sql'), 'utf8');
    for (const [, name] of sql.matchAll(/CREATE TRIGGER "(\w+)"/g)) names.add(name);
  }
  return names;
}

// PostgreSQL triggers whose work the application does on MySQL (ADR-0018 §6), and those with no MySQL counterpart.
const DONE_BY_THE_APPLICATION =
  /_slug_insert$|_slug_redirect$|^User_phone_change_clears_verification$|^PaymentAttempt_invoice_number$|^Refund_credit_note_number$|_search_vector$/;
const NOT_ON_MYSQL = /_catalogue_(insert|update|delete)$/;
// Guards for what PostgreSQL holds as a CHECK MySQL refuses (prisma/mysql/migrations/20261231100000_baseline, part 4).
const FOR_CHECKS = ['Banner_link_check'];

/**
 * The PostgreSQL trigger or CHECK a MySQL guard stands for: one of the same name, else the guard's name without the
 * event it splits off (MySQL triggers have one event each).
 */
function original(trigger: GuardTrigger, postgres: Set<string>): string {
  return postgres.has(trigger.name) ? trigger.name : trigger.name.replace(`_${trigger.event.toLowerCase()}`, '');
}

describe(`the guard triggers of ${GUARDS_FILE}`, () => {
  it('has a MySQL guard for every PostgreSQL guard trigger, and no other besides the CHECK it stands for', () => {
    const postgres = postgresTriggers();
    const postgresGuards = [...postgres].filter(
      (name) => !DONE_BY_THE_APPLICATION.test(name) && !NOT_ON_MYSQL.test(name),
    );
    const mysql = new Set(guards.triggers.map((trigger) => original(trigger, postgres)));

    expect(postgresGuards.filter((name) => !mysql.has(name))).toEqual([]);
    expect([...mysql].filter((name) => !postgres.has(name) && !FOR_CHECKS.includes(name))).toEqual([]);
    expect(postgresGuards.length).toBeGreaterThanOrEqual(23);
  });

  it('drops each trigger before creating it, so the file can run again', () => {
    expect(guards.statements.filter((statement) => /^DROP TRIGGER/i.test(statement))).toEqual(
      guards.triggers.map((trigger) => `DROP TRIGGER IF EXISTS \`${trigger.name}\``),
    );
    expect(new Set(guards.triggers.map((trigger) => trigger.name)).size).toBe(guards.triggers.length);
  });

  it('refuses both updates and direct deletes of every append-only history', () => {
    const appendOnly = guards.triggers.filter((trigger) => /_append_only_/.test(trigger.name));
    const byTable = new Map<string, string[]>();
    for (const trigger of appendOnly)
      byTable.set(trigger.table, [...(byTable.get(trigger.table) ?? []), trigger.event]);

    expect([...byTable.values()].every((events) => events.sort().join() === 'DELETE,UPDATE')).toBe(true);
    expect([...byTable.keys()].sort()).toEqual([
      'ConsentEvent',
      'CostChange',
      'DisputeEvent',
      'DisputeNote',
      'LoyaltyTransaction',
      'PriceChange',
      'ProofOfDelivery',
      'ReturnStatusEvent',
      'SerialUnitEvent',
      'StockMovement',
      'SupportMessage',
    ]);
  });

  it.each([
    ['CashCollection_remit_once', Prisma.CashCollectionScalarFieldEnum],
    ['CashRefundPayout_remit_once', Prisma.CashRefundPayoutScalarFieldEnum],
  ])('lets %s change remittanceId alone: it compares every other column', (name, columns) => {
    const { body } = guards.triggers.find((trigger) => trigger.name === name) as GuardTrigger;
    const compared = [...body.matchAll(/NEW\.`(\w+)` <=> OLD\.`\1`/g)].map(([, column]) => column);

    expect(compared.sort()).toEqual(
      Object.values(columns)
        .filter((column) => column !== 'remittanceId')
        .sort(),
    );
  });

  it('stands down where foreign_key_checks is off, except the CHECK it stands for', () => {
    const relaxed = guards.triggers.filter((trigger) => trigger.body.includes('@@SESSION.foreign_key_checks'));

    expect(guards.triggers.filter((trigger) => !relaxed.includes(trigger)).map((trigger) => trigger.name)).toEqual([
      'Banner_link_check_insert',
      'Banner_link_check_update',
    ]);
  });

  it('keeps its fixed messages within the 128 characters SIGNAL keeps', () => {
    const messages = guards.triggers.flatMap((trigger) =>
      [...trigger.body.matchAll(/MESSAGE_TEXT =\s*'((?:[^']|'')*)'/g)].map(([, text]) => text.replace(/''/g, "'")),
    );

    expect(messages.length).toBeGreaterThan(30);
    expect(messages.filter((text) => text.length > 128)).toEqual([]);
  });
});

describe('parseGuards', () => {
  it('splits on the current delimiter and leaves comment lines out', () => {
    const file = parseGuards(
      [
        '-- a comment line ending with the delimiter;',
        'DELIMITER //',
        'DROP TRIGGER IF EXISTS `T_x`//',
        '-- why',
        'CREATE TRIGGER `T_x` BEFORE DELETE ON `T` FOR EACH ROW',
        'BEGIN',
        '  -- inside',
        "  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'no';",
        'END//',
        'DELIMITER ;',
      ].join('\n'),
    );

    expect(file.statements).toEqual([
      'DROP TRIGGER IF EXISTS `T_x`',
      "CREATE TRIGGER `T_x` BEFORE DELETE ON `T` FOR EACH ROW\nBEGIN\n  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'no';\nEND",
    ]);
    expect(file.triggers).toEqual([
      {
        name: 'T_x',
        table: 'T',
        timing: 'BEFORE',
        event: 'DELETE',
        body: "BEGIN\n  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'no';\nEND",
      },
    ]);
  });

  it('refuses a statement left without its delimiter', () => {
    expect(() => parseGuards('DELIMITER //\nDROP TRIGGER IF EXISTS `T`')).toThrow('has no delimiter');
  });
});

describe('guardsState', () => {
  const trigger = (name: string, body = 'BEGIN SET @a = 1; END'): GuardTrigger => ({
    name,
    table: 'T',
    timing: 'BEFORE',
    event: 'UPDATE',
    body,
  });
  const file = { statements: [], triggers: [trigger('A'), trigger('B')] };

  it('is installed when every trigger is there as written, ignoring whitespace and comments', () => {
    expect(guardsState(file, [trigger('A'), trigger('B', 'BEGIN\n  -- note\n  SET @a = 1;\nEND')])).toEqual({
      state: 'installed',
      problems: [],
    });
  });

  it('is missing when none is there, and names any trigger the file does not define', () => {
    expect(guardsState(file, [])).toEqual({ state: 'missing', problems: [] });
    expect(guardsState(file, [trigger('C')])).toEqual({
      state: 'missing',
      problems: [`trigger C on T is in the database, not in ${GUARDS_FILE}`],
    });
  });

  it('is partial when some are missing or written differently', () => {
    expect(guardsState(file, [trigger('A', 'BEGIN SET @a = 2; END')])).toEqual({
      state: 'partial',
      problems: [`trigger B of ${GUARDS_FILE} is not in the database`, `trigger A differs from ${GUARDS_FILE}`],
    });
  });
});
