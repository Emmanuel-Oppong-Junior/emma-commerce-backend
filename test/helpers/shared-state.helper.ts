import { INestApplicationContext } from '@nestjs/common';
import { Redis } from 'ioredis';
import { setTimeout as sleep } from 'node:timers/promises';
import { PrismaService } from '../../src/prisma/prisma.service';
import { REDIS_CLIENT } from '../../src/redis/redis.module';
import { ExpiringKeys } from '../../src/shared-state/expiring-keys';
import { DatabaseExpiringKeys } from '../../src/shared-state/database/database-expiring-keys';
import { selectStateBackend } from '../../src/config/state-backend';

/**
 * Test access to the shared short-lived state behind the stores, by the keys both backends use: Redis keys, or
 * StateEntry rows with STATE_BACKEND=database. Only live keys count, as Redis forgets expired ones.
 */
export interface StateProbe {
  /** The live keys starting with `prefix`. */
  keys(prefix: string): Promise<string[]>;
  /** A string key's value (not a code entry: Redis keeps those as hashes). */
  value(key: string): Promise<string | null>;
  /** The ms until the key expires; -1 without an expiry, -2 when it does not exist (as PTTL). */
  msLeft(key: string): Promise<number>;
  set(key: string, value: string, ttlMs: number): Promise<void>;
  delete(keys: readonly string[]): Promise<void>;
  deletePrefix(prefix: string): Promise<void>;
  /** Ends the key's time now, as if it had run out. */
  expire(key: string): Promise<void>;
}

export function redisStateProbe(redis: Redis): StateProbe {
  const keys = async (prefix: string) => {
    const found: string[] = [];
    let cursor = '0';
    do {
      const [next, batch] = await redis.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 1000);
      found.push(...batch);
      cursor = next;
    } while (cursor !== '0');
    return found;
  };
  const remove = async (names: readonly string[]) => {
    if (names.length > 0) await redis.del(...names);
  };
  return {
    keys,
    value: (key) => redis.get(key),
    msLeft: (key) => redis.pttl(key),
    set: async (key, value, ttlMs) => void (await redis.set(key, value, 'PX', ttlMs)),
    delete: remove,
    deletePrefix: async (prefix) => remove(await keys(prefix)),
    expire: async (key) => {
      await redis.pexpire(key, 1);
      await sleep(5);
    },
  };
}

export function databaseStateProbe(prisma: PrismaService): StateProbe {
  const live = () => ({ OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] });
  return {
    keys: async (prefix) =>
      (await prisma.stateEntry.findMany({ where: { key: { startsWith: prefix }, ...live() }, select: { key: true } }))
        .map(({ key }) => key)
        .sort(),
    value: async (key) => (await prisma.stateEntry.findFirst({ where: { key, ...live() } }))?.value ?? null,
    msLeft: async (key) => {
      const entry = await prisma.stateEntry.findFirst({ where: { key, ...live() } });
      if (!entry) return -2;
      return entry.expiresAt ? entry.expiresAt.getTime() - Date.now() : -1;
    },
    set: async (key, value, ttlMs) => {
      const expiresAt = new Date(Date.now() + ttlMs);
      await prisma.stateEntry.deleteMany({ where: { key } });
      await prisma.stateEntry.create({ data: { key, value, expiresAt } });
    },
    delete: async (keys) => void (await prisma.stateEntry.deleteMany({ where: { key: { in: [...keys] } } })),
    deletePrefix: async (prefix) =>
      void (await prisma.stateEntry.deleteMany({ where: { key: { startsWith: prefix } } })),
    expire: async (key) =>
      void (await prisma.stateEntry.updateMany({ where: { key }, data: { expiresAt: new Date(Date.now() - 1) } })),
  };
}

/**
 * The suite runs with STATE_BACKEND=database (run.sh E2E_STATE=database, the MySQL runs, or a spec importing
 * database-state-backend first): there is no Redis at all. For cases that hold in one mode only, decided before any
 * app exists.
 */
export function databaseStateBackend(): boolean {
  return selectStateBackend(process.env.STATE_BACKEND) === 'database';
}

/** STATE_BACKEND=database: the shared state is StateEntry rows. */
export function usesDatabaseState(app: INestApplicationContext): boolean {
  return app.get(ExpiringKeys) instanceof DatabaseExpiringKeys;
}

/** The probe of the backend `app` runs with. */
export function stateProbe(app: INestApplicationContext): StateProbe {
  return usesDatabaseState(app)
    ? databaseStateProbe(app.get(PrismaService))
    : redisStateProbe(app.get<Redis>(REDIS_CLIENT));
}
