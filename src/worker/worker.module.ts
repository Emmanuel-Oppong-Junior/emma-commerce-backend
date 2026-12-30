import { Module } from '@nestjs/common';
import { CommonsModule } from '../commons/commons.module';
import { StoreFeaturesModule } from '../store-features/store-features.module';
import { BackgroundWorkModule } from './background-work.module';
import { WorkerHealthServer } from './worker-health.server';

/**
 * Root module of the `ROLE=worker` process: the background work (BackgroundWorkModule) and the health endpoints on
 * PORT. It has no GraphQL or HTTP API.
 */
@Module({
  imports: [BackgroundWorkModule, CommonsModule, StoreFeaturesModule.forRoot()],
  providers: [WorkerHealthServer],
})
export class WorkerModule {}
