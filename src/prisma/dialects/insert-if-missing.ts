import { Prisma } from '../../generated/prisma/client';
import { BUILD_DIALECT } from './build-dialect';
import { DatabaseDialect } from './database-dialect';

export interface ExistingRow {
  /** The columns of the unique key a duplicate shares: PostgreSQL's conflict target (any unique key when absent) */
  key?: readonly string[];
  /** The caller updates the existing row next, in the same transaction (needs `key`) */
  thenUpdate?: boolean;
}

/**
 * An INSERT that leaves a row with the same unique key alone (PostgreSQL's ON CONFLICT DO NOTHING). `into` is the
 * table and its columns, `rows` VALUES (...) or a SELECT. On MySQL the existing row stays locked: with `thenUpdate`
 * exclusively (ON DUPLICATE KEY UPDATE of a key column to itself), since INSERT IGNORE's shared lock would deadlock two
 * transactions both upgrading it; otherwise shared (INSERT IGNORE), letting readers and foreign key checks through.
 * INSERT IGNORE also turns other errors into warnings (a value too long is cut short): pass checked values.
 */
export function insertIfMissing(
  into: Prisma.Sql,
  rows: Prisma.Sql,
  existing: ExistingRow = {},
  dialect: DatabaseDialect = BUILD_DIALECT,
): Prisma.Sql {
  const key = (existing.key ?? []).map(identifier);
  if (existing.thenUpdate && key.length === 0) throw new Error('insertIfMissing: thenUpdate needs the key columns');
  if (dialect === 'postgresql') {
    const target = key.length > 0 ? Prisma.sql`(${Prisma.join(key, ', ')}) ` : Prisma.empty;
    return Prisma.sql`INSERT INTO ${into} ${rows} ON CONFLICT ${target}DO NOTHING`;
  }
  if (existing.thenUpdate) return Prisma.sql`INSERT INTO ${into} ${rows} ON DUPLICATE KEY UPDATE ${key[0]} = ${key[0]}`;
  return Prisma.sql`INSERT IGNORE INTO ${into} ${rows}`;
}

function identifier(column: string): Prisma.Sql {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(column)) throw new Error(`insertIfMissing: "${column}" is not a column name`);
  return Prisma.raw(`"${column}"`);
}
