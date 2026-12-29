import { Prisma } from '../../generated/prisma/client';
import { BUILD_DIALECT } from './build-dialect';
import { DatabaseDialect } from './database-dialect';

/**
 * A text column as a name key in SQL: lower case, every whitespace run one space, trimmed (the twin of the
 * locationNameKey-style functions). PostgreSQL's regexp_replace replaces every run only with the 'g' flag; MySQL's
 * replaces every run and takes no flags there.
 */
export function nameKey(column: Prisma.Sql, dialect: DatabaseDialect = BUILD_DIALECT): Prisma.Sql {
  return dialect === 'postgresql'
    ? Prisma.sql`lower(btrim(regexp_replace(${column}, '[[:space:]]+', ' ', 'g')))`
    : Prisma.sql`LOWER(TRIM(REGEXP_REPLACE(${column}, '[[:space:]]+', ' ')))`;
}
