import { Prisma } from '../../generated/prisma/client';
import { BUILD_DIALECT } from './build-dialect';
import { DatabaseDialect } from './database-dialect';

type JsonFilterPath = NonNullable<Prisma.JsonNullableFilterBase['path']>;

/** The path of a Prisma JSON filter: the keys on PostgreSQL, a JSONPath string ($.a.b) on MySQL. */
export function jsonPath(keys: readonly string[], dialect: DatabaseDialect = BUILD_DIALECT): JsonFilterPath {
  if (dialect === 'postgresql') return [...keys] as unknown as JsonFilterPath;
  const steps = keys.map((key) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? key : JSON.stringify(key)));
  return `$.${steps.join('.')}` as unknown as JsonFilterPath;
}
