import { Prisma } from '../../generated/prisma/client';
import { BUILD_DIALECT } from './build-dialect';
import { DatabaseDialect } from './database-dialect';

export type RowLockMode = 'update' | 'share';

/**
 * The locking clause of a SELECT. A shared lock is FOR SHARE on PostgreSQL and LOCK IN SHARE MODE on MySQL, the only
 * form MariaDB knows. There is no OF <table> (MariaDB has none), and MySQL locks the rows of every table in FROM: lock
 * with a query whose FROM is the table to lock, the other tables in subqueries, whose rows neither database locks.
 */
export function rowLock(mode: RowLockMode, dialect: DatabaseDialect = BUILD_DIALECT): Prisma.Sql {
  if (mode === 'update') return Prisma.sql`FOR UPDATE`;
  return dialect === 'postgresql' ? Prisma.sql`FOR SHARE` : Prisma.sql`LOCK IN SHARE MODE`;
}
