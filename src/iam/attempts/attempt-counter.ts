import { Inject, Injectable } from '@nestjs/common';
import { Redis } from 'ioredis';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { AttemptLimit, attemptKey, AttemptOutcome, attemptOutcome } from './attempt-limits';

/**
 * Failed-attempt counters for sign-in secrets, shared by every API instance: in Redis, or StateEntry rows with
 * STATE_BACKEND=database (DatabaseAttemptCounter).
 */
export abstract class AttemptCounter {
  /** Counts an attempt; refused once the subject has used up its attempts, until the cooldown ends. */
  async attempt(limit: AttemptLimit, subject: string): Promise<AttemptOutcome> {
    const { count, ttlMs } = await this.increment(limit, subject);
    return attemptOutcome(limit, count, ttlMs);
  }

  /**
   * Adds one to the subject's count within the limit's window, counted before it is checked so concurrent guesses
   * cannot all slip in under the limit. The first attempt opens the window and the last one allowed restarts it, so the
   * cooldown runs in full from then; refused attempts do not extend it. Returns the count and the ms until it expires.
   */
  abstract increment(limit: AttemptLimit, subject: string): Promise<{ count: number; ttlMs: number }>;

  /** The subject's count within the current window, without adding to it. */
  abstract count(limit: AttemptLimit, subject: string): Promise<number>;

  /** A success: the subject's earlier failures no longer count. */
  abstract clear(limit: AttemptLimit, subject: string): Promise<void>;
}

/* KEYS: counter. ARGV: attempts allowed, cooldown ms. Returns {count, ms left}. */
const ATTEMPT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 or count == tonumber(ARGV[1]) or redis.call('PTTL', KEYS[1]) < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return {count, redis.call('PTTL', KEYS[1])}
`;

@Injectable()
export class RedisAttemptCounter extends AttemptCounter {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {
    super();
  }

  async increment(limit: AttemptLimit, subject: string): Promise<{ count: number; ttlMs: number }> {
    const [count, ttlMs] = (await this.redis.eval(
      ATTEMPT_SCRIPT,
      1,
      attemptKey(limit, subject),
      limit.maxAttempts,
      limit.cooldownMs,
    )) as [number, number];
    return { count, ttlMs };
  }

  async count(limit: AttemptLimit, subject: string): Promise<number> {
    return Number((await this.redis.get(attemptKey(limit, subject))) ?? 0);
  }

  async clear(limit: AttemptLimit, subject: string): Promise<void> {
    await this.redis.del(attemptKey(limit, subject));
  }
}
