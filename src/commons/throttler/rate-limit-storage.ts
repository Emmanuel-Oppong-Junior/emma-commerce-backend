import { ThrottlerStorage } from '@nestjs/throttler';

export const THROTTLE_KEY_PREFIX = 'throttle';

export type ThrottlerStorageRecord = Awaited<ReturnType<ThrottlerStorage['increment']>>;

/** What one hit leaves, in ms: the window's count and time left, and whether the client is blocked and for how long. */
export interface ThrottleHit {
  totalHits: number;
  hitsMs: number;
  blocked: boolean;
  blockMs: number;
}

/** The hit counter and the block marker (which holds the hit count that caused the block) of a throttler and key. */
export function throttleKeys(throttlerName: string, key: string): { hits: string; blocked: string } {
  const base = `${THROTTLE_KEY_PREFIX}:${throttlerName}:${key}`;
  return { hits: `${base}:hits`, blocked: `${base}:blocked` };
}

const toSeconds = (ms: number) => Math.ceil(ms / 1000);

export function toStorageRecord({ totalHits, hitsMs, blocked, blockMs }: ThrottleHit): ThrottlerStorageRecord {
  return {
    totalHits,
    timeToExpire: toSeconds(hitsMs),
    isBlocked: blocked,
    timeToBlockExpire: blocked ? toSeconds(blockMs) : 0,
  };
}

/**
 * The throttler's counts, shared by every API instance (PLAT-04): in Redis, or StateEntry rows with
 * STATE_BACKEND=database (ADR-0019 rule 4). One atomic step per hit, mirroring @nestjs/throttler 6's in-memory
 * storage: while blocked no hits are counted, and once the block ends counting starts again from zero; with
 * blockDuration <= 0 a request over the limit is refused until the window ends. Durations are in ms.
 */
export abstract class RateLimitStorage implements ThrottlerStorage {
  abstract increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord>;
}
