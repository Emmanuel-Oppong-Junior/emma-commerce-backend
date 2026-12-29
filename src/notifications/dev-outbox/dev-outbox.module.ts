import { DynamicModule, Module } from '@nestjs/common';
import { loadedStateBackend } from '../../config/state-backend';
import { DevOutbox, DisabledDevOutbox, RedisDevOutbox } from './dev-outbox';
import { DevOutboxResolver } from './dev-outbox.resolver';

@Module({})
export class DevOutboxModule {
  /** Off with STATE_BACKEND=database: the outbox is a Redis list. */
  static async forRoot(): Promise<DynamicModule> {
    const database = (await loadedStateBackend()) === 'database';
    return {
      module: DevOutboxModule,
      providers: [{ provide: DevOutbox, useClass: database ? DisabledDevOutbox : RedisDevOutbox }, DevOutboxResolver],
      exports: [DevOutbox],
    };
  }
}
