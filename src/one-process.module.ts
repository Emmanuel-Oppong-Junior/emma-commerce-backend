import { Module } from '@nestjs/common';
import { AppModule } from './app.module';
import { BackgroundWorkModule } from './worker/background-work.module';

/**
 * Root module of the `ROLE=all` process (ADR-0019 rule 1, shared hosting): the API and the background work in one Nest
 * application, so one database pool. The API's listener is the only one: the worker's health server is left out, and
 * the API's /health/live and /health/ready cover the process (they check what the worker's do).
 */
@Module({
  imports: [AppModule, BackgroundWorkModule],
})
export class OneProcessModule {}
