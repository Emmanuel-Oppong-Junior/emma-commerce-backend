import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CacheModule } from '@nestjs/cache-manager';
import { envValidationSchema } from './config/env.validation';
import { cacheConfig } from './config/cache.config';
import { RedisModule } from './redis/redis.module';
import { PrismaModule } from './prisma/prisma.module';
import { JobsModule } from './jobs/jobs.module';
import { SharedStateModule } from './shared-state/shared-state.module';
import { ObservabilityModule } from './observability/observability.module';

/**
 * Global infrastructure both processes need: validated config, the cache, Redis (with STATE_BACKEND=redis only),
 * Prisma, the job queue and the shared short-lived state (Redis or the database, by STATE_BACKEND), metrics.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // Tests get their env from .env.test only; never fall through to a developer's .env (real email, Redis).
      ignoreEnvFile: process.env.NODE_ENV === 'test',
      validationSchema: envValidationSchema,
      validationOptions: { libraryOptions: { abortEarly: false } },
    }),
    CacheModule.registerAsync(cacheConfig),
    RedisModule.forRoot(),
    PrismaModule,
    JobsModule.forRoot(),
    SharedStateModule.forRoot(),
    ObservabilityModule,
  ],
})
export class PlatformModule {}
