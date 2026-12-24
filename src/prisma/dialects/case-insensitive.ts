import { BUILD_DIALECT } from './build-dialect';
import { DatabaseDialect } from './database-dialect';

/**
 * A Prisma string filter that ignores letter case. PostgreSQL gets mode: 'insensitive'; MySQL has no such mode, so the
 * filter goes as it is and the column's case-insensitive collation (from the MySQL migrations) does the work.
 */
export function caseInsensitive<F extends object>(filter: F, dialect: DatabaseDialect = BUILD_DIALECT): F {
  return dialect === 'postgresql' ? ({ ...filter, mode: 'insensitive' } as F) : filter;
}
