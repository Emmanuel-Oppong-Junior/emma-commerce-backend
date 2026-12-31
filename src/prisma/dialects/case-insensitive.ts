import { Prisma } from '../../generated/prisma/client';
import { BUILD_DIALECT } from './build-dialect';
import { DatabaseDialect } from './database-dialect';

/**
 * A Prisma string filter that ignores letter case. PostgreSQL gets mode: 'insensitive'; MySQL has no such mode, so the
 * filter goes as it is and the column's case-insensitive collation (from the MySQL migrations) does the work.
 */
export function caseInsensitive<F extends object>(filter: F, dialect: DatabaseDialect = BUILD_DIALECT): F {
  return dialect === 'postgresql' ? ({ ...filter, mode: 'insensitive' } as F) : filter;
}

/**
 * The raw SQL condition "`column` is one of `values`, ignoring letter case", for a column with a case-insensitive
 * collation on MySQL (caseInsensitiveColumns in prisma/mysql/emulation.json). PostgreSQL compares lower(column) with the
 * values lower-cased; MySQL compares the column itself, so its collation ignores the case (and, in
 * utf8mb4_unicode_520_ci, accents) and its index serves.
 */
export function inIgnoringCase(
  column: Prisma.Sql,
  values: readonly string[],
  dialect: DatabaseDialect = BUILD_DIALECT,
): Prisma.Sql {
  if (values.length === 0) throw new Error('inIgnoringCase needs at least one value');
  const lowered = [...new Set(values.map((value) => value.toLowerCase()))];
  return dialect === 'postgresql'
    ? Prisma.sql`lower(${column}) = ANY(${lowered}::text[])`
    : Prisma.sql`${column} IN (${Prisma.join(lowered)})`;
}

/**
 * The raw SQL condition "`column` matches the LIKE `pattern`, ignoring letter case", for a column with a
 * case-insensitive collation on MySQL (caseInsensitiveColumns in prisma/mysql/emulation.json). PostgreSQL: ILIKE, which
 * a trigram index serves; MySQL: LIKE, which compares by the column's collation. A backslash escapes % and _ on both.
 */
export function likeIgnoringCase(
  column: Prisma.Sql,
  pattern: string,
  dialect: DatabaseDialect = BUILD_DIALECT,
): Prisma.Sql {
  return dialect === 'postgresql' ? Prisma.sql`${column} ILIKE ${pattern}` : Prisma.sql`${column} LIKE ${pattern}`;
}
