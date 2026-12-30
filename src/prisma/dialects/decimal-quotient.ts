import { Prisma } from '../../generated/prisma/client';
import { BUILD_DIALECT } from './build-dialect';
import { DatabaseDialect } from './database-dialect';

/**
 * `dividend / divisor` in exact decimal arithmetic, precise enough that rounding it, or a product of it, to the pesewa
 * comes out as on PostgreSQL (ADR-0018 §7). PostgreSQL keeps at least 16 significant digits of a quotient; MySQL only
 * the dividend's decimals plus div_precision_increment (4), so there 33,333.33 x (33,333.33 / 99,999.99) rounds to
 * 11,111.10 instead of 11,111.11. MySQL gets the dividend widened to 30 decimals, its most.
 */
export function decimalQuotient(
  dividend: Prisma.Sql,
  divisor: Prisma.Sql,
  dialect: DatabaseDialect = BUILD_DIALECT,
): Prisma.Sql {
  return dialect === 'postgresql'
    ? Prisma.sql`((${dividend}) / (${divisor}))`
    : Prisma.sql`(CAST(${dividend} AS DECIMAL(65, 30)) / (${divisor}))`;
}
