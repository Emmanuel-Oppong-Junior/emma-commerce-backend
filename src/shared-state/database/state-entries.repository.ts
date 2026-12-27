import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { isLive, LiveValues, StateChange, StoredValue } from './stored-value';

// A row inserted only so it can be locked: expired from the start, so every reader sees the key as absent.
const LOCKABLE_PLACEHOLDER = { value: '', expiresAt: new Date(0) };
// Rounds before giving up on a key whose row keeps vanishing (the purge deleting it between two statements).
const MAX_ROUNDS = 3;
const RETRY = Symbol('retry');
// The key column on MySQL is VARCHAR(191), where INSERT IGNORE (createMany with skipDuplicates) would silently cut a
// longer key short; every backend refuses one instead.
export const STATE_KEY_MAX_LENGTH = 191;

interface LockedRow {
  key: string;
  value: string;
  expiresAt: Date | null;
}

function assertKeysFit(keys: readonly string[]): void {
  const tooLong = keys.find((key) => key.length > STATE_KEY_MAX_LENGTH);
  if (tooLong !== undefined) {
    throw new Error(
      `A state key of ${tooLong.length} characters ("${tooLong.split(':')[0]}:…") is longer than the ` +
        `${STATE_KEY_MAX_LENGTH} a StateEntry key holds`,
    );
  }
}

/**
 * The StateEntry table behind the database state stores (STATE_BACKEND=database). Raw SQL runs on PostgreSQL, MySQL 8
 * and MariaDB 10.6 alike (double-quoted identifiers, times as parameters, FOR UPDATE), and inserts that may meet an
 * existing key go through createMany with skipDuplicates (ON CONFLICT DO NOTHING, or INSERT IGNORE). Times come from
 * the caller's clock, as Redis's TTLs come from Redis's.
 */
@Injectable()
export class StateEntriesRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** The live values of the keys: one query on the primary key. */
  async live(keys: readonly string[], now: Date): Promise<Map<string, StoredValue>> {
    if (keys.length === 0) return new Map();
    const rows = await this.prisma.stateEntry.findMany({
      where: { key: { in: [...keys] }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    });
    return new Map(rows.map(({ key, value, expiresAt }) => [key, { value, expiresAt }]));
  }

  /** SET: the key holds this value, whatever it held. Of two concurrent writes the later one stays. */
  async put(key: string, stored: StoredValue): Promise<void> {
    assertKeysFit([key]);
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const inserted = await this.prisma.stateEntry.createMany({ data: [{ key, ...stored }], skipDuplicates: true });
      if (inserted.count === 1) return;
      const updated = await this.prisma.stateEntry.updateMany({ where: { key }, data: stored });
      if (updated.count === 1) return;
    }
    throw new Error('A state entry could not be written: its row kept vanishing');
  }

  /** SET NX: written only when the key holds no live value; of two concurrent takers exactly one gets it. */
  async putIfAbsent(key: string, stored: StoredValue, now: Date): Promise<boolean> {
    assertKeysFit([key]);
    const inserted = await this.prisma.stateEntry.createMany({ data: [{ key, ...stored }], skipDuplicates: true });
    if (inserted.count === 1) return true;
    const taken = await this.prisma.stateEntry.updateMany({ where: { key, expiresAt: { lte: now } }, data: stored });
    return taken.count === 1;
  }

  /** DEL */
  async remove(keys: readonly string[]): Promise<void> {
    if (keys.length > 0) await this.prisma.stateEntry.deleteMany({ where: { key: { in: [...keys] } } });
  }

  /**
   * One atomic step on the keys, as a Redis script is: their rows are locked for one short transaction (in key order,
   * so two steps never deadlock), `step` sees their live values and names what to write. It must be pure: a round is
   * retried when the purge deleted a row before it was locked.
   */
  async change<T>(keys: readonly string[], now: Date, step: (live: LiveValues) => StateChange<T>): Promise<T> {
    assertKeysFit(keys);
    const locked = [...new Set(keys)].sort();
    for (let round = 0; round < MAX_ROUNDS; round++) {
      // A missing row cannot be locked. The placeholders are inserted outside the transaction: inside it, MySQL's shared
      // lock on a duplicate key turns two concurrent steps into a deadlock.
      await this.prisma.stateEntry.createMany({
        data: locked.map((key) => ({ key, ...LOCKABLE_PLACEHOLDER })),
        skipDuplicates: true,
      });
      const outcome = await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<LockedRow[]>`
          SELECT "key", "value", "expiresAt" FROM "StateEntry"
          WHERE "key" IN (${Prisma.join(locked)})
          ORDER BY "key"
          FOR UPDATE`;
        if (rows.length < locked.length) return RETRY;
        const live = new Map(
          rows
            .filter((row) => isLive(row.expiresAt, now))
            .map(({ key, value, expiresAt }) => [key, { value, expiresAt }]),
        );
        const change = step(live);
        await this.write(tx, locked, change.writes);
        return change;
      });
      if (outcome !== RETRY) return outcome.result;
    }
    throw new Error('State entries could not be locked: their rows kept vanishing');
  }

  /**
   * Deletes up to `limit` rows expired before `now`, on the caller's transaction. It locks them first and skips the
   * rows a step holds rather than wait for them (a later run takes those): the database may delete in any order, so
   * waiting could deadlock with a step that locked several keys.
   */
  async purgeExpired(tx: Prisma.TransactionClient, now: Date, limit: number): Promise<number> {
    const expired = await tx.$queryRaw<{ key: string }[]>`
      SELECT "key" FROM "StateEntry"
      WHERE "expiresAt" < ${now}
      ORDER BY "key"
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED`;
    if (expired.length === 0) return 0;
    const { count } = await tx.stateEntry.deleteMany({
      where: { key: { in: expired.map(({ key }) => key) }, expiresAt: { lt: now } },
    });
    return count;
  }

  private async write(
    tx: Prisma.TransactionClient,
    locked: readonly string[],
    writes: ReadonlyMap<string, StoredValue | null> = new Map(),
  ): Promise<void> {
    for (const [key, stored] of writes) {
      if (!locked.includes(key)) throw new Error('A state step wrote a key it had not locked');
      if (stored === null) await tx.stateEntry.deleteMany({ where: { key } });
      else await tx.stateEntry.updateMany({ where: { key }, data: stored });
    }
  }
}
