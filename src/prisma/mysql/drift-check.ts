import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { dialectOfUrl } from '../dialects/database-dialect';
import { mariaDbPoolConfig } from '../dialects/driver-adapter';
import { MysqlCatalog, mysqlDrift, parseEmulation } from '../dialects/mysql-drift';
import {
  GUARDS_FILE,
  GuardsState,
  GuardTrigger,
  guardsState,
  INSTALLED_TRIGGERS_SQL,
  parseGuards,
} from '../dialects/mysql-guards';

// `npm run drift:mysql` (ADR-0018 §5; compiled, `node dist/prisma/mysql/drift-check.js` in the cPanel bundle): applies
// prisma/mysql/migrations to the database in DATABASE_URL (from the environment, else .env; meant for a fresh or scratch
// MySQL/MariaDB database, or one already migrated), then compares it with prisma/mysql/schema.prisma, allowing only what
// prisma/mysql/emulation.json lists. It also says whether the guard triggers of prisma/mysql/guards.sql are installed:
// a host may refuse triggers (ADR-0018 §6), so all or none is no drift, but some of them, or a trigger the file does not
// define, is. Exit 0: no drift; 2: drift, each difference printed; 1: the check failed.
const CONFIG = 'prisma.mysql.config.ts';
const SCHEMA = 'prisma/mysql/schema.prisma';
const EMULATION = 'prisma/mysql/emulation.json';
const GENERATED = /\b(VIRTUAL|STORED|PERSISTENT) GENERATED\b/i;

async function main(): Promise<number> {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Set DATABASE_URL to the MySQL or MariaDB database to check (mysql://...)');
  if (dialectOfUrl(url) !== 'mysql') throw new Error('DATABASE_URL must name a MySQL or MariaDB database');
  const emulation = parseEmulation(JSON.parse(readFileSync(EMULATION, 'utf8')));

  prisma(['migrate', 'deploy', '--config', CONFIG], 'inherit');
  const diff = prisma(
    ['migrate', 'diff', '--config', CONFIG, '--from-config-datasource', '--to-schema', SCHEMA, '--script'],
    'pipe',
  );
  const { catalog, guards } = await readDatabase(url);
  const problems = [...mysqlDrift(diff, catalog, emulation), ...guards.problems];
  for (const problem of problems) console.log(`drift: ${problem}`);
  console.log(guardsLine(guards));
  console.log(problems.length === 0 ? `No drift from ${SCHEMA}` : `${problems.length} differences from ${SCHEMA}`);
  return problems.length === 0 ? 0 : 2;
}

function prisma(args: string[], stdout: 'inherit' | 'pipe'): string {
  const output = execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, PRISMA_HIDE_UPDATE_MESSAGE: '1', CHECKPOINT_DISABLE: '1' },
    stdio: ['ignore', stdout, 'inherit'],
  });
  return output ?? '';
}

function guardsLine({ state }: GuardsState): string {
  if (state === 'installed') return `guards: installed (${GUARDS_FILE})`;
  if (state === 'missing')
    return `guards: not installed (the guard installer adds ${GUARDS_FILE} where the host allows)`;
  return `guards: some of ${GUARDS_FILE} only, listed above (install the guards again)`;
}

async function readDatabase(url: string): Promise<{ catalog: MysqlCatalog; guards: GuardsState }> {
  const adapter = await new PrismaMariaDb({ ...mariaDbPoolConfig(url), connectionLimit: 1 }).connect();
  try {
    const pool = adapter.underlyingDriver();
    const rows = async <T>(sql: string): Promise<T[]> => (await pool.query(sql)) as T[];
    const [{ version }] = await rows<{ version: string }>('SELECT VERSION() AS version');
    const [{ collation }] = await rows<{ collation: string }>(
      'SELECT DEFAULT_COLLATION_NAME AS collation FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = DATABASE()',
    );
    const tables = await rows<{ table: string; collation: string }>(
      "SELECT TABLE_NAME AS `table`, TABLE_COLLATION AS collation FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'",
    );
    const columns = await rows<{ table: string; column: string; collation: string | null; extra: string }>(
      'SELECT TABLE_NAME AS `table`, COLUMN_NAME AS `column`, COLLATION_NAME AS collation, EXTRA AS extra FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()',
    );
    const indexes = await rows<{ table: string; name: string; nonUnique: number | bigint; type: string }>(
      'SELECT TABLE_NAME AS `table`, INDEX_NAME AS name, NON_UNIQUE AS nonUnique, INDEX_TYPE AS type FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND SEQ_IN_INDEX = 1',
    );
    // MySQL names CHECK constraints per schema and lists their table in TABLE_CONSTRAINTS only; MariaDB names them per
    // table (its JSON columns each get one named after the column) and lists the table in CHECK_CONSTRAINTS.
    const checks = await rows<{ table: string; name: string; clause: string }>(
      /MariaDB/i.test(version)
        ? 'SELECT TABLE_NAME AS `table`, CONSTRAINT_NAME AS name, CHECK_CLAUSE AS clause FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()'
        : "SELECT tc.TABLE_NAME AS `table`, tc.CONSTRAINT_NAME AS name, cc.CHECK_CLAUSE AS clause FROM information_schema.TABLE_CONSTRAINTS tc JOIN information_schema.CHECK_CONSTRAINTS cc ON cc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA AND cc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME WHERE tc.CONSTRAINT_SCHEMA = DATABASE() AND tc.CONSTRAINT_TYPE = 'CHECK'",
    );
    const [locks] = await rows<{ rows: number | bigint; minId: number | null; maxId: number | null }>(
      'SELECT COUNT(*) AS `rows`, MIN(id) AS minId, MAX(id) AS maxId FROM `TransactionLock`',
    );
    const triggers = await rows<GuardTrigger>(INSTALLED_TRIGGERS_SQL);
    const guards = guardsState(parseGuards(readFileSync(GUARDS_FILE, 'utf8')), triggers);
    const catalog: MysqlCatalog = {
      databaseCollation: collation,
      tables,
      columns: columns.map(({ extra, ...column }) => ({ ...column, generated: GENERATED.test(extra) })),
      indexes: indexes.map(({ nonUnique, ...index }) => ({ ...index, unique: Number(nonUnique) === 0 })),
      checks,
      transactionLocks: {
        rows: Number(locks.rows),
        minId: locks.minId === null ? null : Number(locks.minId),
        maxId: locks.maxId === null ? null : Number(locks.maxId),
      },
    };
    return { catalog, guards };
  } finally {
    await adapter.dispose();
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
