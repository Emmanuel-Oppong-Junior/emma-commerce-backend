import { BullModule } from '@nestjs/bullmq';
import { DynamicModule, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { redisConnectionOptions } from '../redis/redis.module';
import { selectStateBackend } from '../config/state-backend';
import { JOB_QUEUE_DEFAULTS, JobQueue } from './job-queues';
import { BackgroundJobs } from './background-jobs';
import { BullBackgroundJobs } from './bullmq/bull-background-jobs';
import { DatabaseBackgroundJobs } from './database/database-background-jobs';
import { DatabaseJobsRepository } from './database/database-jobs.repository';

/**
 * The job queue behind the BackgroundJobs port, as producers. Both roles import it; only the worker runs jobs (BullMQ
 * processors, or the DatabaseJobRunner), so the API never consumes them.
 */
@Module({})
export class JobsModule {
  /**
   * Chooses the backend once, from STATE_BACKEND after the env (and a .env file) is loaded: BullMQ queues on Redis
   * (default), or the database queue (ADR-0019 rule 4), which registers no BullMQ module, connection or worker.
   */
  static async forRoot(): Promise<DynamicModule> {
    await ConfigModule.envVariablesLoaded;
    return selectStateBackend(process.env.STATE_BACKEND) === 'database' ? databaseJobs() : bullJobs();
  }
}

function bullJobs(): DynamicModule {
  return {
    module: JobsModule,
    global: true,
    imports: [
      BullModule.forRootAsync({
        inject: [ConfigService],
        useFactory: (config: ConfigService) => ({ connection: redisConnectionOptions(config) }),
      }),
      BullModule.registerQueue(
        ...Object.values(JobQueue).map((name) => ({ name, defaultJobOptions: JOB_QUEUE_DEFAULTS[name] })),
      ),
    ],
    providers: [{ provide: BackgroundJobs, useClass: BullBackgroundJobs }],
    exports: [BullModule, BackgroundJobs],
  };
}

function databaseJobs(): DynamicModule {
  return {
    module: JobsModule,
    global: true,
    providers: [DatabaseJobsRepository, { provide: BackgroundJobs, useClass: DatabaseBackgroundJobs }],
    exports: [BackgroundJobs, DatabaseJobsRepository],
  };
}
