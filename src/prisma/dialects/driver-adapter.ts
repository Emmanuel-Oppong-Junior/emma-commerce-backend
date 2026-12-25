import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaPg } from '@prisma/adapter-pg';
import { DatabaseDialect, dialectOfUrl } from './database-dialect';

type MariaDbPoolConfig = Exclude<ConstructorParameters<typeof PrismaMariaDb>[0], string | { getConnection: unknown }>;

// So that raw SQL means on MySQL what it means on PostgreSQL (ADR-0018 §4): READ COMMITTED (InnoDB's default
// REPEATABLE READ adds gap locks), double-quoted identifiers, || as concatenation, UTC for NOW() and column defaults.
export const MYSQL_SESSION_SQL = [
  'SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED',
  "SET SESSION sql_mode = CONCAT_WS(',', NULLIF(@@SESSION.sql_mode, ''), 'ANSI_QUOTES', 'PIPES_AS_CONCAT'), " +
    "time_zone = '+00:00'",
];

const BUILD_COMMAND: Readonly<Record<DatabaseDialect, string>> = {
  postgresql: 'npx prisma generate',
  mysql: 'npm run generate:mysql',
};

/** The Prisma driver adapter for DATABASE_URL, refused when the URL names another database than the client's. */
export function driverAdapterFor(url: string, clientDialect: DatabaseDialect): PrismaPg | PrismaMariaDb {
  const dialect = dialectOfUrl(url);
  if (dialect !== clientDialect) {
    throw new Error(
      `DATABASE_URL names a ${dialect} database but the Prisma client was generated for ${clientDialect}: ` +
        `generate the ${dialect} client with \`${BUILD_COMMAND[dialect]}\` or point DATABASE_URL at ${clientDialect}`,
    );
  }
  // JIT compiles the large catalogue statements (facets, search pages) on every execution: 1-2 s each instead of
  // under 300 ms, measured in the P9-L load test. Behind PgBouncer this startup option needs ignore_startup_parameters.
  if (dialect === 'postgresql') return new PrismaPg({ connectionString: url, options: '-c jit=off' });
  return new PrismaMariaDb(mariaDbPoolConfig(url));
}

/** Pool settings from a mysql:// or mariadb:// URL; query parameters pass through as mariadb driver options. */
export function mariaDbPoolConfig(url: string): MariaDbPoolConfig {
  const parsed = new URL(url);
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (database === '') throw new Error('DATABASE_URL names no database: add it as the path, e.g. mysql://host/shop');
  const options = Object.fromEntries([...parsed.searchParams].map(([name, value]) => [name, driverOption(value)]));
  return {
    ...options,
    host: parsed.hostname.replace(/^\[(.*)\]$/, '$1'),
    ...(parsed.port !== '' && { port: Number(parsed.port) }),
    user: decodeURIComponent(parsed.username) || undefined,
    password: decodeURIComponent(parsed.password) || undefined,
    database,
    initSql: MYSQL_SESSION_SQL,
  };
}

function driverOption(value: string): string | number | boolean {
  if (value === 'true' || value === 'false') return value === 'true';
  return /^\d+$/.test(value) ? Number(value) : value;
}
