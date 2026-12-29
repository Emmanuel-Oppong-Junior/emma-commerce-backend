import { Injectable } from '@nestjs/common';
import { StateEntriesRepository } from '../../shared-state/database/state-entries.repository';
import {
  counterOf,
  expiresAfter,
  incremented,
  LiveValues,
  msLeft,
  StateChange,
} from '../../shared-state/database/stored-value';
import {
  RateLimitStorage,
  ThrottleHit,
  ThrottlerStorageRecord,
  throttleKeys,
  toStorageRecord,
} from './rate-limit-storage';

export interface ThrottleLimits {
  ttl: number;
  limit: number;
  blockDuration: number;
}

/** The Redis throttle script as a step over the hit counter and the block marker. */
export function throttleHit(
  live: LiveValues,
  keys: { hits: string; blocked: string },
  { ttl, limit, blockDuration }: ThrottleLimits,
  now: Date,
): StateChange<ThrottleHit> {
  const block = live.get(keys.blocked);
  const blockMs = msLeft(block, now);
  if (blockMs > 0) {
    return {
      result: { totalHits: counterOf(block), hitsMs: msLeft(live.get(keys.hits), now), blocked: true, blockMs },
    };
  }
  const hits = incremented(live.get(keys.hits), now, ttl);
  const totalHits = Number(hits.value);
  const hitsMs = msLeft(hits, now);
  if (totalHits <= limit) {
    return { result: { totalHits, hitsMs, blocked: false, blockMs: 0 }, writes: new Map([[keys.hits, hits]]) };
  }
  if (blockDuration > 0) {
    const marker = { value: String(totalHits), expiresAt: expiresAfter(now, blockDuration) };
    return {
      result: { totalHits, hitsMs, blocked: true, blockMs: blockDuration },
      writes: new Map([
        [keys.blocked, marker],
        [keys.hits, null],
      ]),
    };
  }
  return { result: { totalHits, hitsMs, blocked: true, blockMs: hitsMs }, writes: new Map([[keys.hits, hits]]) };
}

/**
 * Throttler storage on StateEntry rows (STATE_BACKEND=database), shared by every process through the database: one
 * short locked transaction over the two keys per hit.
 */
@Injectable()
export class DatabaseThrottlerStorage extends RateLimitStorage {
  constructor(private readonly entries: StateEntriesRepository) {
    super();
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const keys = throttleKeys(throttlerName, key);
    const now = new Date();
    const hit = await this.entries.change([keys.hits, keys.blocked], now, (live) =>
      throttleHit(live, keys, { ttl, limit, blockDuration }, now),
    );
    return toStorageRecord(hit);
  }
}
