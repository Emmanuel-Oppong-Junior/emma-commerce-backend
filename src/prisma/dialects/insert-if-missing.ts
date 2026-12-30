import { Prisma } from '../../generated/prisma/client';
import { BUILD_DIALECT } from './build-dialect';
import { DatabaseDialect } from './database-dialect';

export interface ExistingRow {
  /** The columns of the unique key a duplicate shares (on MySQL, `thenUpdate` assigns the first to itself) */
  key?: readonly string[];
  /** The caller updates the existing row next, in the same transaction (needs `key`) */
  thenUpdate?: boolean;
}

/**
 * An INSERT that leaves a row sharing any unique key with it alone. `into` is the table and its columns, `rows`
 * VALUES (...) or a SELECT. PostgreSQL: ON CONFLICT DO NOTHING without a target, since a target leaves the other unique
 * keys unhandled and two inserts racing on an id made from the same columns would fail on the primary key. MySQL keeps
 * the existing row locked: with `thenUpdate` exclusively (ON DUPLICATE KEY UPDATE of a key column to itself), since
 * INSERT IGNORE's shared lock would deadlock two transactions both upgrading it; otherwise shared (INSERT IGNORE),
 * letting readers and foreign key checks through. INSERT IGNORE also turns other errors into warnings (a value too long
 * is cut short): pass checked values.
 */
export function insertIfMissing(
  into: Prisma.Sql,
  rows: Prisma.Sql,
  existing: ExistingRow = {},
  dialect: DatabaseDialect = BUILD_DIALECT,
): Prisma.Sql {
  const key = (existing.key ?? []).map(identifier);
  if (existing.thenUpdate && key.length === 0) throw new Error('insertIfMissing: thenUpdate needs the key columns');
  if (dialect === 'postgresql') return Prisma.sql`INSERT INTO ${into} ${rows} ON CONFLICT DO NOTHING`;
  if (existing.thenUpdate) return Prisma.sql`INSERT INTO ${into} ${rows} ON DUPLICATE KEY UPDATE ${key[0]} = ${key[0]}`;
  return Prisma.sql`INSERT IGNORE INTO ${into} ${rows}`;
}

function identifier(column: string): Prisma.Sql {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(column)) throw new Error(`insertIfMissing: "${column}" is not a column name`);
  return Prisma.raw(`"${column}"`);
}
