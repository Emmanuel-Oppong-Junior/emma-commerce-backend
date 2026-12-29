import { Prisma } from '../../generated/prisma/client';

/**
 * Reads a whole number a raw query returned. The databases type counts and sums apart (ADR-0018): PostgreSQL's count
 * and sum of integers are bigint and its EXTRACT numeric, MySQL's count is BIGINT and its sum of integers DECIMAL, so
 * Prisma hands them over as bigint, Decimal or number. Refused unless whole and within JavaScript's safe range.
 */
export function rawInteger(value: unknown, column: string): number {
  let number = Number.NaN;
  if (typeof value === 'number') number = value;
  else if (typeof value === 'bigint') number = Number(value);
  else if (Prisma.Decimal.isDecimal(value) && value.isInteger()) number = value.toNumber();
  if (!Number.isSafeInteger(number)) throw new Error(`${column} is not a whole number: ${String(value)}`);
  return number;
}

/** Reads a boolean column a raw query returned: a boolean on PostgreSQL, 0 or 1 (TINYINT) on MySQL. */
export function rawBoolean(value: unknown, column: string): boolean {
  if (typeof value === 'boolean') return value;
  if (value === 0 || value === 1) return value === 1;
  throw new Error(`${column} is not a boolean: ${String(value)}`);
}
