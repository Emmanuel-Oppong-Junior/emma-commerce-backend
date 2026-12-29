import { ConfigModule } from '@nestjs/config';
import { Redis } from 'ioredis';
import {
  FEATURES_CACHE_KEY,
  FeatureSwitchesCache,
  MemoryFeatureSwitchesCache,
  RedisFeatureSwitchesCache,
} from './feature-switches-cache';
import { StoreFeaturesModule } from './store-features.module';

describe('RedisFeatureSwitchesCache', () => {
  it('keeps the switches under one key with a ttl in ms, and deletes it', async () => {
    const redis = { get: jest.fn().mockResolvedValue('{"WISHLIST":false}'), set: jest.fn(), del: jest.fn() };
    const cache = new RedisFeatureSwitchesCache(redis as unknown as Redis);

    await expect(cache.read()).resolves.toBe('{"WISHLIST":false}');
    await cache.write('{"REVIEWS":true}', 5_000);
    await cache.clear();

    expect(redis.get).toHaveBeenCalledWith(FEATURES_CACHE_KEY);
    expect(redis.set).toHaveBeenCalledWith(FEATURES_CACHE_KEY, '{"REVIEWS":true}', 'PX', 5_000);
    expect(redis.del).toHaveBeenCalledWith(FEATURES_CACHE_KEY);
  });
});

describe('MemoryFeatureSwitchesCache', () => {
  beforeEach(() => jest.useFakeTimers({ now: Date.parse('2026-12-29T10:00:00.000Z') }));
  afterEach(() => jest.useRealTimers());

  it('keeps the switches for their ttl only', async () => {
    const cache = new MemoryFeatureSwitchesCache();
    await expect(cache.read()).resolves.toBeNull();

    await cache.write('{"WISHLIST":false}', 5_000);
    jest.advanceTimersByTime(4_999);
    await expect(cache.read()).resolves.toBe('{"WISHLIST":false}');
    jest.advanceTimersByTime(1);

    await expect(cache.read()).resolves.toBeNull();
  });

  it('forgets the switches when cleared', async () => {
    const cache = new MemoryFeatureSwitchesCache();
    await cache.write('{"WISHLIST":false}', 5_000);

    await cache.clear();

    await expect(cache.read()).resolves.toBeNull();
  });
});

describe('StoreFeaturesModule.forRoot', () => {
  const configured = process.env.STATE_BACKEND;

  beforeAll(() => ConfigModule.forRoot({ ignoreEnvFile: true }));

  afterEach(() => {
    if (configured === undefined) delete process.env.STATE_BACKEND;
    else process.env.STATE_BACKEND = configured;
  });

  it.each([
    [undefined, RedisFeatureSwitchesCache],
    ['database', MemoryFeatureSwitchesCache],
  ])('caches the switches for STATE_BACKEND=%s in %p', async (backend, cache) => {
    if (backend === undefined) delete process.env.STATE_BACKEND;
    else process.env.STATE_BACKEND = backend;

    const features = await StoreFeaturesModule.forRoot();

    expect(features.global).toBe(true);
    expect(features.providers).toContainEqual({ provide: FeatureSwitchesCache, useClass: cache });
  });
});
