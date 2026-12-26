export interface CounterKey {
  key: string;
  /** The counter's window, starting at its first count; none: the counter never expires. */
  windowMs?: number;
}

/**
 * Short-lived keys every process shares (ADR-0019 rule 4): in Redis, or StateEntry rows with STATE_BACKEND=database.
 * Each operation means what the Redis command named on it means, so both backends keep the same rules and lifetimes.
 */
export abstract class ExpiringKeys {
  /** GET */
  abstract get(key: string): Promise<string | null>;
  /** MGET: one round trip, or one query. */
  abstract getMany(keys: readonly string[]): Promise<(string | null)[]>;
  /** EXISTS */
  abstract exists(key: string): Promise<boolean>;
  /** PTTL: the ms until the key expires; 0 when it is gone or never expires. */
  abstract msLeft(key: string): Promise<number>;
  /** SET key value PX ttlMs */
  abstract set(key: string, value: string, ttlMs: number): Promise<void>;
  /** SET key value PX ttlMs NX: true when this call set it. */
  abstract setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean>;
  /** INCR of every counter in one atomic step; a counter without an expiry gets its window (EXPIRE NX). */
  abstract increment(counters: readonly CounterKey[]): Promise<number[]>;
}
