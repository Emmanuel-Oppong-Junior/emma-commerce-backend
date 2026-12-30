import { Prisma } from '../../generated/prisma/client';
import { BUILD_DIALECT } from './build-dialect';
import { DatabaseDialect } from './database-dialect';

/**
 * The lower-case hex SHA-256 of a text expression's UTF-8 bytes, NULL for NULL (ADR-0018 §7): the analytics customer
 * key of a guest, the same on every database. MySQL's SHA2 hashes the text in its character set, utf8mb4 here.
 */
export function sha256Hex(text: Prisma.Sql, dialect: DatabaseDialect = BUILD_DIALECT): Prisma.Sql {
  return dialect === 'postgresql'
    ? Prisma.sql`encode(sha256(convert_to(${text}, 'UTF8')), 'hex')`
    : Prisma.sql`SHA2(${text}, 256)`;
}
