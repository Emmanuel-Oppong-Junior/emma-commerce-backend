import { fakeStateEntries } from '../../../test/helpers/state-entries.fake';
import { DatabaseThrottlerStorage, throttleHit } from './database-throttler.storage';
import { throttleKeys } from './rate-limit-storage';

const NOW = Date.parse('2026-12-29T10:00:00.000Z');
const MINUTE = 60_000;

describe('DatabaseThrottlerStorage', () => {
  const build = () => {
    const entries = fakeStateEntries();
    return { entries, storage: new DatabaseThrottlerStorage(entries) };
  };
  const advance = (ms: number) => jest.setSystemTime(Date.now() + ms);

  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(() => jest.useRealTimers());

  it('counts hits in the window, blocks the hit over the limit, and counts afresh once the block ends', async () => {
    const { storage } = build();
    const hit = () => storage.increment('client', MINUTE, 2, 30_000, 'auth');

    await expect(hit()).resolves.toEqual({ totalHits: 1, timeToExpire: 60, isBlocked: false, timeToBlockExpire: 0 });
    advance(1_500);
    await expect(hit()).resolves.toEqual({ totalHits: 2, timeToExpire: 59, isBlocked: false, timeToBlockExpire: 0 });
    await expect(hit()).resolves.toEqual({ totalHits: 3, timeToExpire: 59, isBlocked: true, timeToBlockExpire: 30 });

    advance(10_000);
    // While blocked nothing is counted: the reply holds the count that caused the block.
    await expect(hit()).resolves.toEqual({ totalHits: 3, timeToExpire: 0, isBlocked: true, timeToBlockExpire: 20 });
    advance(20_000);
    await expect(hit()).resolves.toEqual({ totalHits: 1, timeToExpire: 60, isBlocked: false, timeToBlockExpire: 0 });
  });

  it('without a block duration, refuses over the limit until the window ends, still counting', async () => {
    const { storage } = build();
    const hit = () => storage.increment('client', MINUTE, 1, 0, 'global');

    await hit();
    advance(20_000);
    await expect(hit()).resolves.toEqual({ totalHits: 2, timeToExpire: 40, isBlocked: true, timeToBlockExpire: 40 });
    await expect(hit()).resolves.toMatchObject({ totalHits: 3, isBlocked: true });
    advance(40_000);
    await expect(hit()).resolves.toEqual({ totalHits: 1, timeToExpire: 60, isBlocked: false, timeToBlockExpire: 0 });
  });

  it('keeps the window from the first hit, and starts a new one once it has passed', async () => {
    const { storage } = build();
    await storage.increment('client', 300, 5, 300, 'test');
    advance(200);
    await expect(storage.increment('client', 300, 5, 300, 'test')).resolves.toMatchObject({ totalHits: 2 });
    advance(100);

    await expect(storage.increment('client', 300, 5, 300, 'test')).resolves.toMatchObject({ totalHits: 1 });
  });

  it('keeps separate counts per throttler name and per key', async () => {
    const { storage } = build();
    await storage.increment('client', MINUTE, 1, MINUTE, 'auth');

    await expect(storage.increment('client', MINUTE, 1, MINUTE, 'global')).resolves.toMatchObject({ totalHits: 1 });
    await expect(storage.increment('other', MINUTE, 1, MINUTE, 'auth')).resolves.toMatchObject({ totalHits: 1 });
    await expect(storage.increment('client', MINUTE, 1, MINUTE, 'auth')).resolves.toMatchObject({ isBlocked: true });
  });

  it('keeps the count under the Redis keys: the hit counter, then the block marker in its place', async () => {
    const { entries, storage } = build();
    const keys = throttleKeys('auth', 'client');

    await storage.increment('client', MINUTE, 1, 30_000, 'auth');
    expect(entries.rows.get(keys.hits)).toEqual({ value: '1', expiresAt: new Date(NOW + MINUTE) });
    expect(keys).toEqual({ hits: 'throttle:auth:client:hits', blocked: 'throttle:auth:client:blocked' });

    await storage.increment('client', MINUTE, 1, 30_000, 'auth');
    expect(entries.rows.has(keys.hits)).toBe(false);
    expect(entries.rows.get(keys.blocked)).toEqual({ value: '2', expiresAt: new Date(NOW + 30_000) });
  });

  it('writes nothing for a hit refused while blocked', () => {
    const keys = throttleKeys('auth', 'client');
    const now = new Date(NOW);
    const live = new Map([[keys.blocked, { value: '6', expiresAt: new Date(NOW + 5_000) }]]);

    expect(throttleHit(live, keys, { ttl: MINUTE, limit: 5, blockDuration: MINUTE }, now)).toEqual({
      result: { totalHits: 6, hitsMs: 0, blocked: true, blockMs: 5_000 },
    });
  });
});
