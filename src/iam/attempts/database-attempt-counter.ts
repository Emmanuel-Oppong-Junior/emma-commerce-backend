import { Injectable } from '@nestjs/common';
import { StateEntriesRepository } from '../../shared-state/database/state-entries.repository';
import { counterOf, expiresAfter, LiveValues, msLeft, StateChange } from '../../shared-state/database/stored-value';
import { AttemptCounter } from './attempt-counter';
import { AttemptLimit, attemptKey } from './attempt-limits';

/** The Redis attempt script as a step: the count rises, and the first and the last allowed attempt restart the window. */
export function countAttempt(
  live: LiveValues,
  key: string,
  limit: AttemptLimit,
  now: Date,
): StateChange<{ count: number; ttlMs: number }> {
  const current = live.get(key);
  const count = counterOf(current) + 1;
  const restart = count === 1 || count === limit.maxAttempts || !current?.expiresAt;
  const expiresAt = restart ? expiresAfter(now, limit.cooldownMs) : current!.expiresAt;
  const stored = { value: String(count), expiresAt };
  return { result: { count, ttlMs: msLeft(stored, now) }, writes: new Map([[key, stored]]) };
}

/** Attempt counters on StateEntry rows (STATE_BACKEND=database): one locked transaction per attempt, one query per read. */
@Injectable()
export class DatabaseAttemptCounter extends AttemptCounter {
  constructor(private readonly entries: StateEntriesRepository) {
    super();
  }

  increment(limit: AttemptLimit, subject: string): Promise<{ count: number; ttlMs: number }> {
    const key = attemptKey(limit, subject);
    const now = new Date();
    return this.entries.change([key], now, (live) => countAttempt(live, key, limit, now));
  }

  async count(limit: AttemptLimit, subject: string): Promise<number> {
    const key = attemptKey(limit, subject);
    return counterOf((await this.entries.live([key], new Date())).get(key));
  }

  clear(limit: AttemptLimit, subject: string): Promise<void> {
    return this.entries.remove([attemptKey(limit, subject)]);
  }
}
