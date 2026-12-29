import { Inject, Injectable } from '@nestjs/common';
import { Redis } from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.module';

export const FEATURES_CACHE_KEY = 'store-features:v1';

/** Every switch as JSON, kept briefly for the request-path checks. */
export abstract class FeatureSwitchesCache {
  abstract read(): Promise<string | null>;
  abstract write(switches: string, ttlMs: number): Promise<void>;
  abstract clear(): Promise<void>;
}

/** Shared by every instance, so a change (which clears it) reaches them all at once. */
@Injectable()
export class RedisFeatureSwitchesCache extends FeatureSwitchesCache {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {
    super();
  }

  read(): Promise<string | null> {
    return this.redis.get(FEATURES_CACHE_KEY);
  }

  async write(switches: string, ttlMs: number): Promise<void> {
    await this.redis.set(FEATURES_CACHE_KEY, switches, 'PX', ttlMs);
  }

  async clear(): Promise<void> {
    await this.redis.del(FEATURES_CACHE_KEY);
  }
}

/**
 * With STATE_BACKEND=database (ADR-0019 rule 4): in this process's memory. A change clears only the copy of the process
 * that made it; the others see it once theirs expires.
 */
@Injectable()
export class MemoryFeatureSwitchesCache extends FeatureSwitchesCache {
  private cached: { switches: string; expiresAt: number } | null = null;

  async read(): Promise<string | null> {
    if (this.cached && this.cached.expiresAt <= Date.now()) this.cached = null;
    return this.cached?.switches ?? null;
  }

  async write(switches: string, ttlMs: number): Promise<void> {
    this.cached = { switches, expiresAt: Date.now() + ttlMs };
  }

  async clear(): Promise<void> {
    this.cached = null;
  }
}
