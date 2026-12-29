import { Prisma } from '../../generated/prisma/client';
import { BUILD_DIALECT } from './build-dialect';
import { DatabaseDialect } from './database-dialect';

/**
 * An integer expression in a raw query's select list, read as a JavaScript number. PostgreSQL types counts and sums
 * bigint (read as BigInt), hence the cast to integer. MySQL types every integer expression but a plain INT column
 * BIGINT or DECIMAL (BigInt or Decimal) and cannot cast to a 32-bit integer, so it casts to DOUBLE, exact to 2^53.
 */
export function integerResult(expression: Prisma.Sql, dialect: DatabaseDialect = BUILD_DIALECT): Prisma.Sql {
  return dialect === 'postgresql'
    ? Prisma.sql`CAST(${expression} AS integer)`
    : Prisma.sql`CAST(${expression} AS DOUBLE)`;
}

/** A boolean column or condition a raw query returns: a boolean on PostgreSQL, 0 or 1 (number or BigInt) on MySQL. */
export type RawBoolean = boolean | number | bigint;
