import { createHash } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client';
import { BUILD_DIALECT } from './build-dialect';
import { DatabaseDialect } from './database-dialect';

/**
 * What a transaction lock is on, in the form PostgreSQL turns into its advisory lock key: a number, or the hashtext
 * (32-bit) or hashtextextended(…, 0) (64-bit) of a name. Each call site keeps the form it had, so PostgreSQL locks
 * exactly the keys it locked before ADR-0018.
 */
export type TransactionLockKey =
  { readonly id: number } | { readonly hashtext: string } | { readonly hashtextextended: string };

/** Rows of the MySQL TransactionLock table (0 to 4095), inserted by the MySQL baseline migration. */
export const TRANSACTION_LOCK_SLOTS = 4096;

type RawQueries = Pick<Prisma.TransactionClient, '$queryRaw'>;

export interface TransactionLocking {
  /** Waits for the lock, held until the transaction ends. */
  lock(db: RawQueries, key: TransactionLockKey): Promise<void>;
  /** Takes the lock only when no other transaction holds it; false when one does. */
  tryLock(db: RawQueries, key: TransactionLockKey): Promise<boolean>;
}

const postgresLocks: TransactionLocking = {
  async lock(db, key) {
    await db.$queryRaw(Prisma.sql`SELECT 1 AS locked FROM pg_advisory_xact_lock(${postgresKey(key)})`);
  },
  async tryLock(db, key) {
    const [{ locked }] = await db.$queryRaw<{ locked: boolean }[]>(
      Prisma.sql`SELECT pg_try_advisory_xact_lock(${postgresKey(key)}) AS locked`,
    );
    return locked;
  },
};

const mysqlLocks: TransactionLocking = {
  async lock(db, key) {
    const slot = lockSlot(key);
    const rows = await db.$queryRaw<{ id: number }[]>(
      Prisma.sql`SELECT id FROM "TransactionLock" WHERE id = ${slot} FOR UPDATE`,
    );
    if (rows.length === 0) throw missingSlot(slot);
  },
  async tryLock(db, key) {
    const slot = lockSlot(key);
    const taken = await db.$queryRaw<{ id: number }[]>(
      Prisma.sql`SELECT id FROM "TransactionLock" WHERE id = ${slot} FOR UPDATE SKIP LOCKED`,
    );
    if (taken.length > 0) return true;
    const held = await db.$queryRaw<{ id: number }[]>(Prisma.sql`SELECT id FROM "TransactionLock" WHERE id = ${slot}`);
    if (held.length === 0) throw missingSlot(slot);
    return false;
  },
};

export function transactionLocksFor(dialect: DatabaseDialect): TransactionLocking {
  return dialect === 'postgresql' ? postgresLocks : mysqlLocks;
}

/**
 * Transaction-scoped locks (ADR-0018 §7): pg_advisory_xact_lock on PostgreSQL; on MySQL a row lock on the
 * TransactionLock row the key hashes to, so unrelated keys sharing a row only wait for each other.
 */
export const TransactionLocks = transactionLocksFor(BUILD_DIALECT);

function postgresKey(key: TransactionLockKey): Prisma.Sql {
  if ('id' in key) return Prisma.sql`${key.id}::bigint`;
  if ('hashtext' in key) return Prisma.sql`hashtext(${key.hashtext})`;
  return Prisma.sql`hashtextextended(${key.hashtextextended}, 0)`;
}

/** The TransactionLock row a key locks on MySQL: the same for a key in every process. */
export function lockSlot(key: TransactionLockKey): number {
  const [form, value] = Object.entries(key)[0] as [string, string | number];
  return createHash('sha256').update(`${form}:${value}`).digest().readUInt32BE(0) % TRANSACTION_LOCK_SLOTS;
}

function missingSlot(slot: number): Error {
  return new Error(`TransactionLock row ${slot} is missing: the MySQL migrations insert rows 0-4095`);
}
