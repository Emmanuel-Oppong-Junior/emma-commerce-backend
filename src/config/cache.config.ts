import { CacheModuleAsyncOptions, CacheModuleOptions } from '@nestjs/cache-manager';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { createKeyv } from '@keyv/redis';
import { selectStateBackend } from './state-backend';

const DEFAULT_TTL_MS = 5 * 60 * 1000;

/**
 * In Redis, so all instances share it (ADR-0011). With STATE_BACKEND=database it is cache-manager's default store in
 * this process's memory (ADR-0019 rule 4): each process warms its own, and a deletion reaches only the process that
 * made it, so another process can serve a value up to its TTL old.
 */
export function cacheOptions(config: ConfigService): CacheModuleOptions {
  if (selectStateBackend(config.get<string>('STATE_BACKEND')) === 'database') return { ttl: DEFAULT_TTL_MS };
  return {
    stores: [
      createKeyv({
        socket: {
          host: config.getOrThrow<string>('REDIS_HOST'),
          port: config.getOrThrow<number>('REDIS_PORT'),
        },
        password: config.get<string>('REDIS_PASSWORD'),
        database: config.getOrThrow<number>('REDIS_DB'),
      }),
    ],
    ttl: DEFAULT_TTL_MS,
  };
}

export const cacheConfig: CacheModuleAsyncOptions = {
  isGlobal: true,
  imports: [ConfigModule],
  useFactory: cacheOptions,
  inject: [ConfigService],
};
