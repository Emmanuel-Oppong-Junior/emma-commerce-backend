import { DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { CommonsModule } from '../commons/commons.module';
import { loadedStateBackend } from '../config/state-backend';
import { FeatureGuard } from './feature.guard';
import { FeatureSwitchesCache, MemoryFeatureSwitchesCache, RedisFeatureSwitchesCache } from './feature-switches-cache';
import { StoreFeaturesResolver } from './store-features.resolver';
import { StoreFeaturesService } from './store-features.service';

/** Global, like Prisma: the API and the worker both check switches from many modules (P8-F). */
@Module({})
export class StoreFeaturesModule {
  static async forRoot(): Promise<DynamicModule> {
    const database = (await loadedStateBackend()) === 'database';
    return {
      module: StoreFeaturesModule,
      global: true,
      imports: [CommonsModule],
      providers: [
        StoreFeaturesService,
        StoreFeaturesResolver,
        { provide: APP_GUARD, useClass: FeatureGuard },
        { provide: FeatureSwitchesCache, useClass: database ? MemoryFeatureSwitchesCache : RedisFeatureSwitchesCache },
      ],
      exports: [StoreFeaturesService],
    };
  }
}
