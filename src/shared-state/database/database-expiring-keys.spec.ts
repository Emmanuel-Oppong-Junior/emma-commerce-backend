import { fakeStateEntries } from '../../../test/helpers/state-entries.fake';
import { DatabaseExpiringKeys } from './database-expiring-keys';

const NOW = Date.parse('2026-12-26T10:00:00.000Z');

describe('DatabaseExpiringKeys', () => {
  const build = () => {
    const entries = fakeStateEntries();
    return { entries, keys: new DatabaseExpiringKeys(entries) };
  };
  const advance = (ms: number) => jest.setSystemTime(Date.now() + ms);

  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(() => jest.useRealTimers());

  it('keeps a value until its time is up (SET PX, GET, EXISTS, PTTL)', async () => {
    const { keys } = build();

    await keys.set('mfa:step-up:u1:s1', '123', 10_000);
    advance(9_999);

    await expect(keys.get('mfa:step-up:u1:s1')).resolves.toBe('123');
    await expect(keys.exists('mfa:step-up:u1:s1')).resolves.toBe(true);
    await expect(keys.msLeft('mfa:step-up:u1:s1')).resolves.toBe(1);
    advance(1);
    await expect(keys.get('mfa:step-up:u1:s1')).resolves.toBeNull();
    await expect(keys.exists('mfa:step-up:u1:s1')).resolves.toBe(false);
    await expect(keys.msLeft('mfa:step-up:u1:s1')).resolves.toBe(0);
  });

  it('overwrites a value and its time (SET)', async () => {
    const { keys } = build();
    await keys.set('k', 'old', 1_000);

    await keys.set('k', 'new', 5_000);
    advance(2_000);

    await expect(keys.get('k')).resolves.toBe('new');
  });

  it('reads several keys at once, null for the absent and the expired (MGET)', async () => {
    const { keys } = build();
    await keys.set('a', '1', 1_000);
    await keys.set('b', '2', 5_000);
    advance(1_000);

    await expect(keys.getMany(['a', 'b', 'c'])).resolves.toEqual([null, '2', null]);
    await expect(keys.getMany([])).resolves.toEqual([]);
  });

  it('sets a key only while it holds nothing live, so one caller per window wins (SET NX PX)', async () => {
    const { keys } = build();

    await expect(keys.setIfAbsent('jobs:failed-alert:webhooks', 'w1', 3_600_000)).resolves.toBe(true);
    await expect(keys.setIfAbsent('jobs:failed-alert:webhooks', 'w2', 3_600_000)).resolves.toBe(false);
    advance(3_600_000);
    await expect(keys.setIfAbsent('jobs:failed-alert:webhooks', 'w3', 3_600_000)).resolves.toBe(true);
    await expect(keys.get('jobs:failed-alert:webhooks')).resolves.toBe('w3');
  });

  it('counts within a window that starts at the first count, then starts again (INCR, EXPIRE NX)', async () => {
    const { keys } = build();
    const hit = () => keys.increment([{ key: 'guest-order-link:v1:o1', windowMs: 60_000 }]);

    await expect(hit()).resolves.toEqual([1]);
    advance(30_000);
    await expect(hit()).resolves.toEqual([2]);
    await expect(keys.msLeft('guest-order-link:v1:o1')).resolves.toBe(30_000);
    advance(30_000);
    await expect(hit()).resolves.toEqual([1]);
  });

  it('counts every counter of one step, and keeps a counter without a window forever (session generations)', async () => {
    const { keys } = build();

    await expect(
      keys.increment([
        { key: 'velocity:A:x', windowMs: 3_600_000 },
        { key: 'velocity:B:x', windowMs: 86_400_000 },
      ]),
    ).resolves.toEqual([1, 1]);
    await keys.increment([{ key: 'auth:session-generation:u1' }]);
    await keys.increment([{ key: 'auth:session-generation:u1' }]);
    advance(365 * 86_400_000);

    await expect(keys.get('auth:session-generation:u1')).resolves.toBe('2');
    await expect(keys.getMany(['velocity:A:x', 'velocity:B:x'])).resolves.toEqual([null, null]);
    await expect(keys.increment([])).resolves.toEqual([]);
  });
});
