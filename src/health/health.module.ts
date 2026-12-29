import { DynamicModule, Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { HealthController } from './health.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { loadedStateBackend } from '../config/state-backend';
import { RedisHealthIndicator } from './indicators/redis.health-indicator';
import { CloudinaryHealthIndicator } from './indicators/cloudinary.health-indicator';

@Module({})
export class HealthModule {
  /** Redis is checked only where the process uses it: not with STATE_BACKEND=database. */
  static async forRoot(): Promise<DynamicModule> {
    const redis = (await loadedStateBackend()) === 'redis';
    return {
      module: HealthModule,
      imports: [TerminusModule, PrismaModule],
      controllers: [HealthController],
      providers: [...(redis ? [RedisHealthIndicator] : []), CloudinaryHealthIndicator],
    };
  }
}
