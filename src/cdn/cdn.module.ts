import { DynamicModule, Module } from '@nestjs/common';
import { CommonsModule } from '../commons/commons.module';
import { loadedStateBackend } from '../config/state-backend';
import { CDN_PURGER, LoggingCdnPurger } from './cdn-purger';
import { CdnPurges, DisabledCdnPurges, RedisCdnPurges } from './cdn-purges';

/**
 * CDN invalidation for the worker, off with STATE_BACKEND=database. The real CDN adapter replaces LoggingCdnPurger when
 * hosting picks a CDN.
 */
@Module({})
export class CdnModule {
  static async forRoot(): Promise<DynamicModule> {
    const database = (await loadedStateBackend()) === 'database';
    return {
      module: CdnModule,
      imports: [CommonsModule],
      providers: [
        { provide: CdnPurges, useClass: database ? DisabledCdnPurges : RedisCdnPurges },
        { provide: CDN_PURGER, useClass: LoggingCdnPurger },
      ],
      exports: [CdnPurges],
    };
  }
}
