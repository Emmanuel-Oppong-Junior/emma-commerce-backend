import { ConfigService } from '@nestjs/config';
import { cacheOptions } from './cache.config';

jest.mock('@keyv/redis', () => ({ createKeyv: jest.fn(() => 'redis-store') }));

const configWith = (values: Record<string, unknown>) =>
  ({
    get: (key: string) => values[key],
    getOrThrow: (key: string) => values[key],
  }) as unknown as ConfigService;

describe('cacheOptions', () => {
  it('keeps the cache in Redis with STATE_BACKEND=redis', () => {
    const options = cacheOptions(
      configWith({ STATE_BACKEND: 'redis', REDIS_HOST: 'redis', REDIS_PORT: 6379, REDIS_DB: 0 }),
    );

    expect(options).toEqual({ stores: ['redis-store'], ttl: 5 * 60 * 1000 });
  });

  it("uses cache-manager's in-memory store with STATE_BACKEND=database, reading no Redis setting", () => {
    expect(cacheOptions(configWith({ STATE_BACKEND: 'database' }))).toEqual({ ttl: 5 * 60 * 1000 });
  });
});
