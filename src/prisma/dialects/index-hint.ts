import { Prisma } from '../../generated/prisma/client';
import { BUILD_DIALECT } from './build-dialect';
import { DatabaseDialect } from './database-dialect';

/**
 * Names the index MySQL reads a table by, after the table in FROM. PostgreSQL locks the rows of a locking read in its
 * ORDER BY order; MySQL in the order of the index it reads them by, which it may pick differently per query (on a
 * small table, any). A locking read that must lock in a fixed order names its unique index; nothing on PostgreSQL.
 */
export function forceIndex(index: string, dialect: DatabaseDialect = BUILD_DIALECT): Prisma.Sql {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(index)) throw new Error(`forceIndex: "${index}" is not an index name`);
  return dialect === 'postgresql' ? Prisma.empty : Prisma.raw(`FORCE INDEX ("${index}")`);
}
