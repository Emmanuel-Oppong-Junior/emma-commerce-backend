// The cPanel start (P12-C.4): Passenger -> <application root>/app.js -> releases/<bundle>/app.js -> this file. The
// process listens at once, answers 503 with the reason while it sets itself up (settings, database checks, the
// migrations with a dump first on updates, the guard triggers, the first Owner), then hands the same server to Nest,
// since Passenger installs the first server that listens and refuses a second. A failed step leaves it answering 503
// SETUP_FAILED, with no background work, until the application is restarted. The VPS target never loads this file.
import { telemetry } from '../instrument';
import { ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import type { EventEmitter } from 'node:events';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseEnv } from 'node:util';
import type { Connection } from 'mariadb';
import { setupAnswer, SetupState, SetupStep } from './first-start-state';
import {
  cpanelEnvTemplate,
  missingKeys,
  OWNER_ACCOUNT_KEYS,
  OWNER_SUPPLIED_KEYS,
  secretsDecision,
  withValues,
} from './settings';
import { DatabaseFacts, databasePreflight, DEFAULT_CONNECTION_LIMIT, Preflight } from './database-preflight';
import { migrationPlan, MigrationPlan, MigrationRow, prismaMigrationFailure } from './migration-plan';
import { dumpDatabase, findDumpTool } from './database-dump';
import { insideWebRoot } from './host-paths';

const RELEASE_DIR = resolve(__dirname, '..', '..');
/** Passenger's working directory: the application root, where .env and backups/ live. */
const APP_ROOT = process.cwd();
const ENV_FILE = join(APP_ROOT, '.env');
const BACKUPS_DIR = join(APP_ROOT, 'backups');
const SETUP_LOCK = 'emma_first_start';
/** Prisma Migrate's own lock while it applies migrations (MySQL GET_LOCK). */
const PRISMA_MIGRATE_LOCK = 'prisma_migrate';
const LOCK_POLL_MS = 2_000;
/** Keeps the setup connection, which holds the lock, from the server's idle timeout during long migrations. */
const PING_MS = 30_000;
const DATABASE_RETRY_MS = 15_000;
/** Passenger kills a stopping process after 60 s; a migration in flight gets most of that. */
const STOP_WAIT_MS = 50_000;
const RESTART = 'then restart the application in Setup Node.js App';
const FILL_IN = `Fill in the missing values in .env in the application root (File Manager: Edit), ${RESTART}`;

class SetupFailure extends Error {
  constructor(
    readonly step: SetupStep,
    message: string,
    readonly action: string,
    readonly details: { migration?: string; missing?: string[] } = {},
  ) {
    super(message);
  }
}

let state: SetupState = { kind: 'in-progress', step: 'runtime', detail: 'starting' };
let migrationChild: ChildProcess | undefined;
const release = releaseTag();

function log(level: 'info' | 'warn' | 'error', message: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({
    context: 'FirstStart',
    level,
    message,
    release,
    timestamp: new Date().toISOString(),
    ...fields,
  });
  if (level === 'error') console.error(line);
  else console.log(line);
}

function step(next: SetupStep, detail: string, migration?: string): void {
  state = { kind: 'in-progress', step: next, detail, ...(migration && { migration }) };
  log('info', `Setup: ${detail}`, { step: next, ...(migration && { migration }) });
}

function answerDuringSetup(req: IncomingMessage, res: ServerResponse): void {
  if (state.kind === 'ready') return;
  const answer = setupAnswer(state, req.url ?? '/', new Date());
  res.writeHead(answer.status, answer.headers);
  res.end(JSON.stringify(answer.body));
}

const server = createServer();
server.on('request', answerDuringSetup);
server.listen(process.env.PORT ?? 3000);
stopOnPassengerExit();
void runSetup();

async function runSetup(): Promise<void> {
  for (;;) {
    try {
      await setUp();
      return;
    } catch (error) {
      const failure =
        error instanceof SetupFailure
          ? error
          : new SetupFailure(
              state.kind === 'in-progress' ? state.step : 'start',
              describe(error),
              `See the log, ${RESTART}`,
            );
      state = {
        kind: 'failed',
        step: failure.step,
        error: failure.message,
        action: failure.action,
        ...failure.details,
      };
      log('error', `Setup failed at ${failure.step}: ${failure.message}. ${failure.action}`, {
        step: failure.step,
        ...failure.details,
      });
      if (!(error instanceof DatabaseUnreachable)) return;
      state = { ...state, retryAt: new Date(Date.now() + DATABASE_RETRY_MS) } as SetupState;
      await sleep(DATABASE_RETRY_MS);
    }
  }
}

async function setUp(): Promise<void> {
  step('runtime', 'checking the runtime');
  checkWebAssembly();
  ensureEnvFile();
  if (process.env.NODE_ENV !== 'production') {
    throw new SetupFailure(
      'settings',
      `NODE_ENV is ${process.env.NODE_ENV ?? 'unset'}`,
      `Choose Application mode Production in Setup Node.js App, ${RESTART}`,
    );
  }
  if (insideWebRoot(realpathSync(APP_ROOT))) {
    throw new SetupFailure(
      'settings',
      'the application root is inside public_html, which would serve .env to anyone',
      'Create the application with its root outside public_html (for example emma-api) and extract the zip there',
    );
  }

  step('settings', 'reading the settings');
  const missing = missingKeys(process.env, OWNER_SUPPLIED_KEYS);
  if (missing.includes('DATABASE_URL')) {
    throw new SetupFailure('settings', `settings are missing: ${missing.join(', ')}`, FILL_IN, { missing });
  }
  const url = process.env.DATABASE_URL as string;
  if (!/^(mysql|mariadb):\/\//i.test(url)) {
    throw new SetupFailure('settings', 'DATABASE_URL must start with mysql://', FILL_IN, {
      missing: ['DATABASE_URL'],
    });
  }

  step('database', 'checking the database');
  const connection = await connect(url);
  const keepAlive = setInterval(() => {
    connection.ping().catch((error: unknown) => log('warn', `The setup connection failed: ${describe(error)}`));
  }, PING_MS);
  try {
    const preflight = await checkDatabase(connection, url);
    await takeSetupLock(connection);
    // Another process may have written the secrets into .env while this one waited for the lock.
    fillFromEnvFile(readFileSync(ENV_FILE, 'utf8'));
    const plan = await settleMigrations(connection);
    await settleSecretsAndSettings(plan);
    await applyMigrations(url, plan);
    await installGuardTriggers(connection, url, preflight);
    await ensureOwner(url);
  } finally {
    clearInterval(keepAlive);
    // The server drops the lock with the connection anyway; a failure here only matters for the log.
    await connection
      .end()
      .catch((error: unknown) => log('warn', `Could not close the setup connection: ${describe(error)}`));
  }

  step('start', 'starting the application');
  await startApplication();
}

function checkWebAssembly(): void {
  try {
    new WebAssembly.Memory({ initial: 1 });
  } catch (error) {
    throw new SetupFailure(
      'runtime',
      `WebAssembly memory cannot be reserved under this account's limits (${describe(error)})`,
      `Add the environment variable NODE_OPTIONS=--disable-wasm-trap-handler in Setup Node.js App, ${RESTART}`,
    );
  }
}

/** Writes .env from the template when the application root has none; keeps it readable by the account only. */
function ensureEnvFile(): void {
  if (!existsSync(ENV_FILE)) {
    writeFileSync(ENV_FILE, cpanelEnvTemplate(), { mode: 0o600 });
    log('info', 'Wrote .env in the application root from the template: fill in its empty values');
    fillFromEnvFile(cpanelEnvTemplate());
    return;
  }
  if ((statSync(ENV_FILE).mode & 0o077) !== 0) {
    chmodSync(ENV_FILE, 0o600);
    log('warn', '.env was readable by others: now mode 600');
  }
}

class DatabaseUnreachable extends SetupFailure {}

async function connect(url: string): Promise<Connection> {
  const mariadb = await import('mariadb');
  const { mariaDbPoolConfig } = await import('../prisma/dialects/driver-adapter');
  try {
    return await mariadb.createConnection({ ...mariaDbPoolConfig(url), connectTimeout: 10_000 });
  } catch (error) {
    const failure = error as { code?: string; errno?: number; sqlMessage?: string; message: string };
    const reason = failure.sqlMessage ?? failure.message;
    if (isTransient(failure)) {
      throw new DatabaseUnreachable(
        'database',
        `the database is unreachable: ${reason}`,
        'Setup tries again by itself',
      );
    }
    throw new SetupFailure(
      'database',
      `cannot connect to the database: ${reason}`,
      `Check DATABASE_URL in .env (user, password, database, host; special characters percent-encoded), ${RESTART}`,
      { missing: ['DATABASE_URL'] },
    );
  }
}

function isTransient(failure: { code?: string; errno?: number }): boolean {
  if ([1040, 1203, 1226].includes(failure.errno ?? 0)) return true;
  return /ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ECONNRESET|CONNECTION_REFUSED|CONNECTION_TIMEOUT|SOCKET/i.test(
    failure.code ?? '',
  );
}

async function checkDatabase(connection: Connection, url: string): Promise<Preflight> {
  const facts = await readFacts(connection);
  const connectionLimit = Number(new URL(url).searchParams.get('connectionLimit') ?? DEFAULT_CONNECTION_LIMIT);
  const preflight = databasePreflight(facts, connectionLimit);
  for (const warning of preflight.warnings) log('warn', `Database: ${warning}`);
  log('info', `Database: ${facts.versionComment} ${facts.version}, guard triggers ${preflight.guards}`);
  if (preflight.blocking.length > 0) {
    throw new SetupFailure(
      'database',
      preflight.blocking.join('; '),
      `Fix it in cPanel's MySQL Databases or in DATABASE_URL, ${RESTART}; nothing was changed`,
    );
  }
  return preflight;
}

async function readFacts(connection: Connection): Promise<DatabaseFacts> {
  const [row] = (await connection.query(
    'SELECT VERSION() AS version, @@version_comment AS versionComment, DATABASE() AS name, @@log_bin AS logBin, ' +
      '@@log_bin_trust_function_creators AS trust, @@max_allowed_packet AS packet, @@max_connections AS maxConnections, ' +
      '@@max_user_connections AS maxUserConnections, @@lower_case_table_names AS lowerCaseTableNames',
  )) as Record<string, unknown>[];
  const grants = ((await connection.query('SHOW GRANTS')) as Record<string, string>[]).map(
    (grant) => Object.values(grant)[0],
  );
  // MySQL shows an account's own connection limit with the account (whose password hash this never logs), MariaDB
  // with the grants.
  const account = await connection
    .query('SHOW CREATE USER CURRENT_USER()')
    .then((rows: Record<string, string>[]) => rows.map((user) => Object.values(user)[0]))
    .catch((error: unknown) => {
      log('warn', `Could not read the database account's connection limit: ${describe(error)}`);
      return [] as string[];
    });
  const limit = [...account, ...grants]
    .map((text) => /MAX_USER_CONNECTIONS (\d+)/.exec(text)?.[1])
    .find((value) => value !== undefined && Number(value) > 0);
  return {
    version: String(row.version),
    versionComment: String(row.versionComment),
    database: String(row.name),
    grants,
    logBin: Number(row.logBin) === 1,
    trustFunctionCreators: Number(row.trust) === 1,
    maxAllowedPacket: Number(row.packet),
    maxConnections: Number(row.maxConnections),
    maxUserConnections: Number(row.maxUserConnections),
    userConnectionLimit: limit === undefined ? null : Number(limit),
    lowerCaseTableNames: Number(row.lowerCaseTableNames),
  };
}

/** One process sets up at a time; another one waits here (503 in progress) until it is done, then checks again. */
async function takeSetupLock(connection: Connection): Promise<void> {
  step('lock', 'taking the setup lock');
  for (;;) {
    const [{ got }] = (await connection.query('SELECT GET_LOCK(?, 0) AS got', [SETUP_LOCK])) as { got: unknown }[];
    if (Number(got) === 1) return;
    if (state.kind !== 'in-progress' || state.detail !== 'waiting for another process to finish setting up') {
      step('lock', 'waiting for another process to finish setting up');
    }
    await sleep(LOCK_POLL_MS);
  }
}

async function settleMigrations(connection: Connection): Promise<MigrationPlan> {
  for (;;) {
    const plan = migrationPlan(releaseMigrations(), await readMigrationRows(connection));
    if (!plan.unfinished) {
      if (plan.unknown.length > 0) {
        log(
          'warn',
          `The database has migrations this release does not know (an older release?): ${plan.unknown.join(', ')}`,
        );
      }
      return plan;
    }
    const [{ holder }] = (await connection.query('SELECT IS_USED_LOCK(?) AS holder', [PRISMA_MIGRATE_LOCK])) as {
      holder: unknown;
    }[];
    if (holder === null) {
      throw new SetupFailure(
        'migrate',
        `migration ${plan.unfinished.name} failed: ${plan.unfinished.error}`,
        recoveryAction(plan.fresh),
        { migration: plan.unfinished.name },
      );
    }
    step('migrate', 'waiting for a migration another process is applying', plan.unfinished.name);
    await sleep(LOCK_POLL_MS);
  }
}

function recoveryAction(firstInstall: boolean): string {
  if (firstInstall) {
    return `Empty the database in phpMyAdmin (or delete and recreate it in MySQL Databases), fix the cause, ${RESTART}`;
  }
  const dump = newestDump();
  return (
    `Restore the backup taken before this update${dump ? ` (backups/${dump})` : ''} with cPanel's Backup page or ` +
    `phpMyAdmin, extract the previous release's zip, ${RESTART}`
  );
}

async function settleSecretsAndSettings(plan: MigrationPlan): Promise<void> {
  step('settings', 'checking the settings');
  const decision = secretsDecision(process.env, !plan.fresh);
  if ('refuse' in decision) {
    throw new SetupFailure(
      'settings',
      `${decision.refuse.join(', ')} missing from .env while the database holds the store's data`,
      'Put back the .env you kept off the host (File Manager: Upload); new keys would leave two-factor secrets and ' +
        `payment keys unreadable. ${RESTART[0].toUpperCase()}${RESTART.slice(1)}`,
      { missing: decision.refuse },
    );
  }
  if (decision.make.length > 0) {
    const values = Object.fromEntries(decision.make.map((key) => [key, randomBytes(32).toString('hex')]));
    writeFileSync(ENV_FILE, withValues(readFileSync(ENV_FILE, 'utf8'), values), { mode: 0o600 });
    chmodSync(ENV_FILE, 0o600);
    for (const [key, value] of Object.entries(values)) process.env[key] = value;
    log('info', `Made ${decision.make.join(', ')} and wrote them to .env: keep a copy of .env off the host`);
  }
  const missing = [
    ...missingKeys(process.env, OWNER_SUPPLIED_KEYS),
    ...(plan.fresh ? missingKeys(process.env, OWNER_ACCOUNT_KEYS) : []),
  ];
  if (missing.length > 0) {
    throw new SetupFailure('settings', `settings are missing: ${missing.join(', ')}`, FILL_IN, { missing });
  }
  const { envValidationSchema } = await import('../config/env.validation');
  const { error } = envValidationSchema.validate(process.env, { allowUnknown: true, abortEarly: false });
  if (error) {
    const invalid = [...new Set(error.details.map((detail) => String(detail.path[0] ?? detail.context?.key ?? '')))];
    throw new SetupFailure(
      'settings',
      error.details.map((detail) => detail.message).join('; '),
      `Correct ${invalid.filter(Boolean).join(', ') || 'the values named'} in .env, ${RESTART}`,
      { missing: invalid.filter(Boolean) },
    );
  }
}

async function applyMigrations(url: string, plan: MigrationPlan): Promise<void> {
  if (plan.pending.length === 0) return;
  if (!plan.fresh) {
    step('backup', 'backing up the database before the update');
    const tool = findDumpTool();
    if (!tool) {
      log('warn', 'No mysqldump on this host: no backup was taken before the update (take one in cPanel → Backup)');
    } else {
      try {
        const name = await dumpDatabase(tool, url, BACKUPS_DIR, `before-${release}`);
        log('info', `Backed up the database to backups/${name}`);
      } catch (error) {
        throw new SetupFailure(
          'backup',
          `the backup before the update failed: ${describe(error)}`,
          `Free disk space or fix the database user's rights, ${RESTART}; nothing was migrated`,
        );
      }
    }
  }
  step('migrate', `applying ${plan.pending.length} migration(s)`, plan.pending[0]);
  const output = await runPrismaMigrate();
  if (output.code !== 0) {
    const failure = prismaMigrationFailure(output.text);
    throw new SetupFailure('migrate', failure.error, recoveryAction(plan.fresh), {
      ...(failure.migration && { migration: failure.migration }),
    });
  }
  log('info', `Applied ${plan.pending.join(', ')}`);
}

function runPrismaMigrate(): Promise<{ code: number; text: string }> {
  return new Promise((done, fail) => {
    const child = spawn(
      process.execPath,
      [
        join(RELEASE_DIR, 'node_modules/prisma/build/index.js'),
        'migrate',
        'deploy',
        '--config',
        'prisma.mysql.config.ts',
      ],
      {
        cwd: RELEASE_DIR,
        env: { ...process.env, CHECKPOINT_DISABLE: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    migrationChild = child;
    let text = '';
    const read = (chunk: Buffer) => {
      const lines = chunk.toString('utf8');
      text = (text + lines).slice(-64_000);
      for (const line of lines.split('\n').filter((candidate) => candidate.trim() !== '')) {
        const applying = /Applying migration `([^`]+)`/.exec(line)?.[1];
        if (applying) step('migrate', 'applying a migration', applying);
        else log('info', `prisma: ${line.trim()}`);
      }
    };
    child.stdout?.on('data', read);
    child.stderr?.on('data', read);
    child.once('error', fail);
    child.once('close', (code) => {
      migrationChild = undefined;
      done({ code: code ?? 1, text });
    });
  });
}

async function installGuardTriggers(connection: Connection, url: string, preflight: Preflight): Promise<void> {
  step('guards', 'checking the guard triggers');
  const { guardsState, INSTALLED_TRIGGERS_SQL, parseGuards } = await import('../prisma/dialects/mysql-guards');
  const { installGuards } = await import('../prisma/mysql/install-guards');
  const sql = readFileSync(join(RELEASE_DIR, 'prisma/mysql/guards.sql'), 'utf8');
  const installed = (await connection.query(INSTALLED_TRIGGERS_SQL)) as Parameters<typeof guardsState>[1];
  if (guardsState(parseGuards(sql), installed).state === 'installed') {
    log('info', 'Guard triggers: installed');
    return;
  }
  try {
    const install = await installGuards(url, sql);
    if (install.outcome === 'installed') log('info', `Guard triggers: installed ${install.count}`);
    else if (install.outcome === 'refused') {
      log(
        'warn',
        `Guard triggers not installed: the host refuses triggers (${install.reason}); the application still checks every rule`,
        { guards: preflight.guards },
      );
    } else {
      log(
        'error',
        `Guard triggers not installed: ${install.error}; none is left half installed and the application still checks every rule`,
      );
    }
  } catch (error) {
    log('error', `Guard triggers not installed: ${describe(error)}; the application still checks every rule`);
  }
}

async function ensureOwner(url: string): Promise<void> {
  step('owner', 'checking the store has an Owner');
  const { PrismaMariaDb } = await import('@prisma/adapter-mariadb');
  const { PrismaClient } = await import('../generated/prisma/client');
  const { mariaDbPoolConfig } = await import('../prisma/dialects/driver-adapter');
  const { OWNER_ROLE_KEY } = await import('../iam/authorization/permissions');
  const prisma = new PrismaClient({ adapter: new PrismaMariaDb({ ...mariaDbPoolConfig(url), connectionLimit: 1 }) });
  try {
    const owners = await prisma.storeMembership.count({ where: { role: { key: OWNER_ROLE_KEY } } });
    if (owners > 0) {
      if (process.env.OWNER_PASSWORD) {
        log('warn', 'OWNER_PASSWORD is still set in .env: remove it now that the store has an Owner');
      }
      return;
    }
    const missing = missingKeys(process.env, OWNER_ACCOUNT_KEYS);
    if (missing.length > 0) {
      throw new SetupFailure('owner', `the store has no Owner and ${missing.join(', ')} are missing`, FILL_IN, {
        missing,
      });
    }
    const { bootstrapOwner, OwnerBootstrapRefused, parseOwnerBootstrapInput } =
      await import('../owner-bootstrap/owner-bootstrap');
    const { BcryptService } = await import('../iam/hashing/bcrypt.service');
    try {
      const input = await parseOwnerBootstrapInput({
        email: process.env.OWNER_EMAIL,
        password: process.env.OWNER_PASSWORD,
        name: process.env.OWNER_NAME,
      });
      const hashing = new BcryptService();
      const { userId } = await bootstrapOwner(prisma, input, (password) => hashing.hash(password));
      log('info', `Owner created (user ${userId}): sign in, enrol two-factor, then remove OWNER_PASSWORD from .env`);
    } catch (error) {
      if (!(error instanceof OwnerBootstrapRefused)) throw error;
      throw new SetupFailure(
        'owner',
        error.message,
        `Correct OWNER_EMAIL, OWNER_NAME or OWNER_PASSWORD in .env, ${RESTART}`,
        {
          missing: [...OWNER_ACCOUNT_KEYS],
        },
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

async function startApplication(): Promise<void> {
  const { ExpressAdapter } = await import('@nestjs/platform-express');
  const { closeOnSignals, createApi } = await import('../process-start');
  const { OneProcessModule } = await import('../one-process.module');
  const adapter = new ExpressAdapter();
  const app = await createApi(OneProcessModule, adapter);
  try {
    await app.init();
  } catch (error) {
    await app.close().catch((closing: unknown) => log('warn', `Could not stop what had started: ${describe(closing)}`));
    throw error;
  }
  // Passenger put its own request listener first (it reports each request as from 127.0.0.1): only ours goes.
  server.removeListener('request', answerDuringSetup);
  server.on('request', adapter.getInstance());
  state = { kind: 'ready' };
  closeOnSignals(app, telemetry);
  log('info', `Release ${release} is ready: application and background work running`);
}

/**
 * Passenger stops a process by ending its stdin, and kills it 60 s later. During setup a migration in flight gets most
 * of that time; once the application runs, closeOnSignals (src/process-start.ts) takes over.
 */
function stopOnPassengerExit(): void {
  const stop = async (signal: string) => {
    if (state.kind === 'ready') return;
    log('info', `${signal} received during setup`);
    const child = migrationChild;
    if (child) {
      await Promise.race([new Promise((done) => child.once('close', done)), sleep(STOP_WAIT_MS)]);
    }
    process.exit(0);
  };
  const passenger = (globalThis as { PhusionPassenger?: EventEmitter }).PhusionPassenger;
  passenger?.on('exit', () => void stop('Passenger exit'));
  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));
}

async function readMigrationRows(connection: Connection): Promise<MigrationRow[] | null> {
  const [{ found }] = (await connection.query(
    "SELECT COUNT(*) AS found FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '_prisma_migrations'",
  )) as { found: unknown }[];
  if (Number(found) === 0) return null;
  const rows = (await connection.query(
    'SELECT migration_name AS name, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS rolledBack, ' +
      'logs FROM _prisma_migrations ORDER BY started_at',
  )) as { name: string; finished: unknown; rolledBack: unknown; logs: string | null }[];
  return rows.map((row) => ({
    name: row.name,
    finished: Number(row.finished) === 1,
    rolledBack: Number(row.rolledBack) === 1,
    logs: row.logs,
  }));
}

function releaseMigrations(): string[] {
  return readdirSync(join(RELEASE_DIR, 'prisma/mysql/migrations'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

function newestDump(): string | undefined {
  if (!existsSync(BACKUPS_DIR)) return undefined;
  return readdirSync(BACKUPS_DIR)
    .filter((name) => name.endsWith('.sql.gz'))
    .sort()
    .pop();
}

function releaseTag(): string {
  return (JSON.parse(readFileSync(join(RELEASE_DIR, 'RELEASE.json'), 'utf8')) as { tag: string }).tag;
}

/** Takes the file's values for variables unset or empty in the environment; Setup Node.js App's values win. */
function fillFromEnvFile(text: string): void {
  for (const [key, value] of Object.entries(parseEnv(text))) {
    if (value && !process.env[key]?.trim()) process.env[key] = value;
  }
}

function describe(error: unknown): string {
  const failure = error as { sqlMessage?: string; message?: string };
  const message = failure?.sqlMessage ?? failure?.message ?? String(error);
  return message
    .replace(/(mysql|mariadb):\/\/[^\s@]*@/gi, '$1://***@')
    .split('\n')[0]
    .slice(0, 300);
}
