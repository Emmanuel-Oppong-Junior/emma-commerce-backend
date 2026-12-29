import { Inject, Injectable } from '@nestjs/common';
import { Redis } from 'ioredis';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { RateLimitStorage, ThrottlerStorageRecord, throttleKeys, toStorageRecord } from './rate-limit-storage';

/*
 * One atomic step per request, so every instance counts against the same window.
 * KEYS[1] hit counter, KEYS[2] block marker (holds the hit count that caused the block).
 * ARGV ttl, limit, blockDuration, all in milliseconds. Returns {totalHits, hitsPttl, blocked, blockPttl}.
 */
const INCREMENT_SCRIPT = `
local blockPttl = redis.call('PTTL', KEYS[2])
if blockPttl > 0 then
  return {tonumber(redis.call('GET', KEYS[2])), math.max(redis.call('PTTL', KEYS[1]), 0), 1, blockPttl}
end
local ttl = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local blockDuration = tonumber(ARGV[3])
local hits = redis.call('INCR', KEYS[1])
local hitsPttl = redis.call('PTTL', KEYS[1])
if hitsPttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ttl)
  hitsPttl = ttl
end
if hits <= limit then
  return {hits, hitsPttl, 0, 0}
end
if blockDuration > 0 then
  redis.call('SET', KEYS[2], hits, 'PX', blockDuration)
  redis.call('DEL', KEYS[1])
  return {hits, hitsPttl, 1, blockDuration}
end
return {hits, hitsPttl, 1, hitsPttl}
`;

/** Throttler storage shared by every API instance through Redis (PLAT-04). */
@Injectable()
export class RedisThrottlerStorage extends RateLimitStorage {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {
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
    const [totalHits, hitsMs, blocked, blockMs] = (await this.redis.eval(
      INCREMENT_SCRIPT,
      2,
      keys.hits,
      keys.blocked,
      ttl,
      limit,
      blockDuration,
    )) as [number, number, number, number];
    return toStorageRecord({ totalHits, hitsMs, blocked: blocked === 1, blockMs });
  }
}
