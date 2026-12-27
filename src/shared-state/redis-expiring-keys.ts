import { Inject, Injectable } from '@nestjs/common';
import { Redis } from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.module';
import { CounterKey, ExpiringKeys } from './expiring-keys';

/*
 * KEYS are the counters, ARGV[i] the window of KEYS[i] in ms (0: none). A counter's window starts at its first count:
 * the expiry is set only on a key without one.
 */
const INCREMENT_SCRIPT = `
local counts = {}
for i, key in ipairs(KEYS) do
  counts[i] = redis.call('INCR', key)
  if tonumber(ARGV[i]) > 0 and redis.call('PTTL', key) < 0 then
    redis.call('PEXPIRE', key, ARGV[i])
  end
end
return counts
`;

@Injectable()
export class RedisExpiringKeys extends ExpiringKeys {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {
    super();
  }

  get(key: string): Promise<string | null> {
    return this.redis.get(key);
  }

  async getMany(keys: readonly string[]): Promise<(string | null)[]> {
    return keys.length === 0 ? [] : this.redis.mget(...keys);
  }

  async exists(key: string): Promise<boolean> {
    return (await this.redis.exists(key)) > 0;
  }

  async msLeft(key: string): Promise<number> {
    return Math.max(0, await this.redis.pttl(key));
  }

  async set(key: string, value: string, ttlMs: number): Promise<void> {
    await this.redis.set(key, value, 'PX', ttlMs);
  }

  async setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean> {
    return (await this.redis.set(key, value, 'PX', ttlMs, 'NX')) !== null;
  }

  async increment(counters: readonly CounterKey[]): Promise<number[]> {
    if (counters.length === 0) return [];
    return (await this.redis.eval(
      INCREMENT_SCRIPT,
      counters.length,
      ...counters.map(({ key }) => key),
      ...counters.map(({ windowMs }) => windowMs ?? 0),
    )) as number[];
  }
}
