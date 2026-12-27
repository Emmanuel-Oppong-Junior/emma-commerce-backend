import { RedisExpiringKeys } from './redis-expiring-keys';

describe('RedisExpiringKeys', () => {
  const build = () => {
    const redis = {
      get: jest.fn(),
      mget: jest.fn(),
      exists: jest.fn(),
      pttl: jest.fn(),
      set: jest.fn(),
      eval: jest.fn(),
    };
    return { redis, keys: new RedisExpiringKeys(redis as never) };
  };

  it('reads with GET, MGET (one round trip), EXISTS and PTTL', async () => {
    const { redis, keys } = build();
    redis.get.mockResolvedValue('1');
    redis.mget.mockResolvedValue(['2', null]);
    redis.exists.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    redis.pttl.mockResolvedValueOnce(1_500).mockResolvedValueOnce(-2);

    await expect(keys.get('a')).resolves.toBe('1');
    await expect(keys.getMany(['a', 'b'])).resolves.toEqual(['2', null]);
    await expect(keys.getMany([])).resolves.toEqual([]);
    await expect(keys.exists('a')).resolves.toBe(true);
    await expect(keys.exists('b')).resolves.toBe(false);
    await expect(keys.msLeft('a')).resolves.toBe(1_500);
    await expect(keys.msLeft('gone')).resolves.toBe(0);
    expect(redis.mget).toHaveBeenCalledTimes(1);
    expect(redis.mget).toHaveBeenCalledWith('a', 'b');
  });

  it('writes with SET PX, and SET PX NX that answers whether it set the key', async () => {
    const { redis, keys } = build();
    redis.set.mockResolvedValueOnce('OK').mockResolvedValueOnce('OK').mockResolvedValueOnce(null);

    await keys.set('a', '1', 60_000);
    await expect(keys.setIfAbsent('b', 'w', 1_000)).resolves.toBe(true);
    await expect(keys.setIfAbsent('b', 'w', 1_000)).resolves.toBe(false);

    expect(redis.set.mock.calls).toEqual([
      ['a', '1', 'PX', 60_000],
      ['b', 'w', 'PX', 1_000, 'NX'],
      ['b', 'w', 'PX', 1_000, 'NX'],
    ]);
  });

  it('counts every counter in one script, with each window in ms and 0 for none', async () => {
    const { redis, keys } = build();
    redis.eval.mockResolvedValue([3, 1]);

    await expect(
      keys.increment([{ key: 'velocity:A:x', windowMs: 3_600_000 }, { key: 'auth:session-generation:u1' }]),
    ).resolves.toEqual([3, 1]);
    await expect(keys.increment([])).resolves.toEqual([]);

    expect(redis.eval).toHaveBeenCalledTimes(1);
    expect(redis.eval).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('INCR', key)"),
      2,
      'velocity:A:x',
      'auth:session-generation:u1',
      3_600_000,
      0,
    );
  });
});
