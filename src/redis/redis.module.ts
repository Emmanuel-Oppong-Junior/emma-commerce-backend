import { DynamicModule, Inject, Logger, Module, OnApplicationShutdown, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis, RedisOptions } from 'ioredis';
import { loadedStateBackend } from '../config/state-backend';

export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

// A request-path command (throttle check, health probe) fails after this many reconnect attempts instead of hanging.
const COMMAND_RETRIES = 2;

/** Connection settings for every Redis client the process opens: the shared client and BullMQ's connections. */
export function redisConnectionOptions(config: ConfigService): RedisOptions {
  return {
    host: config.getOrThrow<string>('REDIS_HOST'),
    port: config.getOrThrow<number>('REDIS_PORT'),
    password: config.get<string>('REDIS_PASSWORD'),
    db: config.getOrThrow<number>('REDIS_DB'),
  };
}

async function connectRedis(config: ConfigService): Promise<Redis> {
  const logger = new Logger('Redis');
  const client = new Redis({
    ...redisConnectionOptions(config),
    maxRetriesPerRequest: COMMAND_RETRIES,
    lazyConnect: true,
  });
  client.on('error', (error: Error) => logger.error(`Redis connection error: ${error.message}`));
  try {
    await client.connect();
  } catch (error) {
    client.disconnect();
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not connect to Redis at ${client.options.host}:${client.options.port}: ${reason}`);
  }
  return client;
}

/** The process's shared ioredis client, connected at startup and closed on shutdown. */
@Module({})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis) {}

  /**
   * With STATE_BACKEND=database there is no REDIS_CLIENT provider at all (ADR-0019 rule 4): nothing can open a
   * connection, and a class that still needs one fails at startup.
   */
  static async forRoot(): Promise<DynamicModule> {
    if ((await loadedStateBackend()) === 'database') return { module: RedisModule };
    return {
      module: RedisModule,
      global: true,
      providers: [{ provide: REDIS_CLIENT, inject: [ConfigService], useFactory: connectRedis }],
      exports: [REDIS_CLIENT],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.redis && this.redis.status !== 'end') await this.redis.quit();
  }
}
