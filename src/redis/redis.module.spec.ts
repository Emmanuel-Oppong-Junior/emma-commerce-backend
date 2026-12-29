import { ConfigModule } from '@nestjs/config';
import { Redis } from 'ioredis';
import { REDIS_CLIENT, RedisModule } from './redis.module';

describe('RedisModule', () => {
  const configured = process.env.STATE_BACKEND;

  // forRoot waits for the env to be loaded, as PlatformModule loads it first.
  beforeAll(() => ConfigModule.forRoot({ ignoreEnvFile: true }));

  afterEach(() => {
    if (configured === undefined) delete process.env.STATE_BACKEND;
    else process.env.STATE_BACKEND = configured;
  });

  it('provides the shared client to every module by default (STATE_BACKEND=redis)', async () => {
    delete process.env.STATE_BACKEND;

    const redis = await RedisModule.forRoot();

    expect(redis.global).toBe(true);
    expect(redis.providers).toEqual([expect.objectContaining({ provide: REDIS_CLIENT })]);
    expect(redis.exports).toEqual([REDIS_CLIENT]);
  });

  it('provides no client at all with STATE_BACKEND=database, so nothing can open a connection', async () => {
    process.env.STATE_BACKEND = 'database';

    await expect(RedisModule.forRoot()).resolves.toEqual({ module: RedisModule });
  });

  it('closes the client on shutdown, and has nothing to close without one', async () => {
    const quit = jest.fn();

    await new RedisModule({ status: 'ready', quit } as unknown as Redis).onApplicationShutdown();
    await new RedisModule({ status: 'end', quit } as unknown as Redis).onApplicationShutdown();
    await new RedisModule(undefined).onApplicationShutdown();

    expect(quit).toHaveBeenCalledTimes(1);
  });
});
