import type { Prisma } from '../../generated/prisma/client';

/**
 * Reads a list column: a native array on PostgreSQL, a JSON array on MySQL (ADR-0018). A MySQL list never written is
 * null, read as empty like PostgreSQL's unset lists. Writes pass plain arrays, which both clients accept.
 */
export function stringList(value: readonly string[] | Prisma.JsonValue, column: string): string[] {
  if (value === null) return [];
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return value as string[];
  throw new Error(`${column} is not a list of strings`);
}
