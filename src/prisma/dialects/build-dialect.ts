import { Prisma } from '../../generated/prisma/client';
import { DatabaseDialect } from './database-dialect';

// The dialect of the generated Prisma client, chosen at build time (ADR-0018 §3). The client keeps its provider to
// itself; TransactionLock is a model of the MySQL schema only (mysql-schema.ts adds it).
export const BUILD_DIALECT: DatabaseDialect = 'TransactionLock' in Prisma.ModelName ? 'mysql' : 'postgresql';
