import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { dialectOfUrl } from '../dialects/database-dialect';
import { mariaDbPoolConfig } from '../dialects/driver-adapter';
import {
  GUARDS_FILE,
  GuardsFile,
  GuardTrigger,
  guardsState,
  INSTALLED_TRIGGERS_SQL,
  parseGuards,
} from '../dialects/mysql-guards';

// `npm run guards:mysql` (ADR-0018 §6; compiled, `node dist/prisma/mysql/install-guards.js` in the cPanel bundle, whose
// first start also calls installGuards in process):
// installs the guard triggers of prisma/mysql/guards.sql in the MySQL or MariaDB database of DATABASE_URL (from the
// environment, else .env; migrated first), every one or none, replacing those a run installed before. Run it from the
// directory holding prisma/mysql/, as a user who may create triggers there. Exit 0: installed; 3: the host refuses
// triggers, nothing changed; 1: the install failed, no guard left installed (or the message says why the database may
// hold some).

const REFUSED = 3;

// The server's errors when the user may not create triggers: no TRIGGER privilege (1142), binary logging on without
// SUPER or log_bin_trust_function_creators (1419), a privilege only an administrator has (1227), no rights on the
// database (1044).
const REFUSALS: Readonly<Record<number, (database: string) => string>> = {
  1142: (database) =>
    `this database user lacks the TRIGGER privilege on ${database}. Grant it (GRANT TRIGGER ON \`${database}\`.* ` +
    'TO the user) or run the installer as a user who has it.',
  1419: () =>
    'binary logging is on, and this database user has neither the SUPER privilege nor the server setting ' +
    'log_bin_trust_function_creators=1. Ask the host to set log_bin_trust_function_creators, or run the installer as ' +
    'a user with SUPER.',
  1227: () => 'creating triggers needs a privilege this database user lacks.',
  1044: (database) => `this database user may not change ${database}.`,
};

interface SqlFailure {
  errno?: number;
  sqlMessage?: string;
  message: string;
}

class Refused extends Error {}

/** What an install did: all the guards installed, none because the host refuses triggers, or none after a failure. */
export type GuardsInstall =
  | { outcome: 'installed'; count: number; database: string }
  | { outcome: 'refused'; reason: string }
  | { outcome: 'failed'; error: string; refusal: boolean };

/**
 * Installs the guard triggers of `sql` (prisma/mysql/guards.sql) in the migrated database of `url`, every one or none,
 * replacing those a run installed before. Also used in process by the cPanel first start (src/cpanel/first-start.ts).
 */
export async function installGuards(url: string, sql: string): Promise<GuardsInstall> {
  if (dialectOfUrl(url) !== 'mysql') throw new Error('DATABASE_URL must name a MySQL or MariaDB database');
  const guards = parseGuards(sql);
  const adapter = await new PrismaMariaDb({ ...mariaDbPoolConfig(url), connectionLimit: 1 }).connect();
  try {
    const pool = adapter.underlyingDriver();
    const run = async (statement: string) => pool.query(statement);
    const [{ database }] = (await run('SELECT DATABASE() AS `database`')) as { database: string }[];
    try {
      await assertTablesExist(run, guards);
      await probe(run, guards.triggers[0].table, database);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { outcome: 'refused', reason: error.message };
    }
    try {
      for (const statement of guards.statements) await run(statement);
      const state = guardsState(guards, await installedTriggers(run));
      if (state.state !== 'installed')
        throw new Error(`the database differs after installing: ${state.problems.join('; ')}`);
    } catch (error) {
      await removeGuards(run, guards);
      const failure = error as SqlFailure;
      const refusal = failure.errno !== undefined && REFUSALS[failure.errno] !== undefined;
      return { outcome: 'failed', error: failure.sqlMessage ?? failure.message, refusal };
    }
    return { outcome: 'installed', count: guards.triggers.length, database };
  } finally {
    await adapter.dispose();
  }
}

async function main(): Promise<number> {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Set DATABASE_URL to the MySQL or MariaDB database to install the guards in (mysql://...)');
  const install = await installGuards(url, readFileSync(GUARDS_FILE, 'utf8'));
  if (install.outcome === 'refused') {
    console.error(`Refused: the host does not let this user create triggers: ${install.reason}`);
    console.error(
      "Nothing changed in the database. The application still checks every rule itself; only the database's " +
        'second line of defence is missing (ADR-0018 §6).',
    );
    return REFUSED;
  }
  if (install.outcome === 'failed') {
    console.error(`Failed: ${install.error}`);
    console.error('No guard trigger is installed now; fix the cause and install the guards again.');
    return install.refusal ? REFUSED : 1;
  }
  console.log(`Installed the ${install.count} guard triggers of ${GUARDS_FILE} in ${install.database}`);
  return 0;
}

type Run = (sql: string) => Promise<unknown>;

async function assertTablesExist(run: Run, guards: GuardsFile): Promise<void> {
  const tables = [...new Set(guards.triggers.map((trigger) => trigger.table))];
  const rows = (await run(
    `SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${tables
      .map((table) => `'${table}'`)
      .join(', ')})`,
  )) as { name: string }[];
  const found = new Set(rows.map((row) => row.name));
  const missing = tables.filter((table) => !found.has(table));
  if (missing.length > 0) {
    throw new Error(`Tables ${missing.join(', ')} are missing: apply prisma/mysql/migrations first`);
  }
}

/** Creates and drops an empty trigger, so a host that refuses triggers is found before anything changes. */
async function probe(run: Run, table: string, database: string): Promise<void> {
  const name = `emma_guards_probe_${randomBytes(4).toString('hex')}`;
  try {
    await run(`CREATE TRIGGER \`${name}\` BEFORE INSERT ON \`${table}\` FOR EACH ROW BEGIN END`);
  } catch (error) {
    const failure = error as SqlFailure;
    const refusal = failure.errno === undefined ? undefined : REFUSALS[failure.errno];
    if (refusal) throw new Refused(`${refusal(database)} (the server said: ${failure.sqlMessage ?? failure.message})`);
    throw error;
  }
  await run(`DROP TRIGGER \`${name}\``);
}

async function installedTriggers(run: Run): Promise<GuardTrigger[]> {
  return (await run(INSTALLED_TRIGGERS_SQL)) as GuardTrigger[];
}

/** Drops every guard of the file, so a failed install leaves none; says so loudly if even that fails. */
async function removeGuards(run: Run, guards: GuardsFile): Promise<void> {
  try {
    for (const trigger of guards.triggers) await run(`DROP TRIGGER IF EXISTS \`${trigger.name}\``);
  } catch (error) {
    console.error(
      `Could not remove the guards installed so far (${(error as Error).message}): the database may hold some of ` +
        'them; the drift check lists which. Install the guards again once the cause is fixed.',
    );
    throw error;
  }
}

if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    },
  );
}
