import { Prisma } from '../../generated/prisma/client';
import { BUILD_DIALECT } from './build-dialect';
import { DatabaseDialect } from './database-dialect';

/**
 * The statement that brings the query planner's statistics up to date after a bulk load (the demo seed): ANALYZE on
 * PostgreSQL, which would otherwise wait for autovacuum; none on MySQL, where InnoDB recalculates a table's statistics
 * itself once a tenth of its rows changed (innodb_stats_auto_recalc).
 */
export function statisticsRefresh(dialect: DatabaseDialect = BUILD_DIALECT): Prisma.Sql | null {
  return dialect === 'postgresql' ? Prisma.sql`ANALYZE` : null;
}
