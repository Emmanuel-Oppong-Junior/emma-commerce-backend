import { BullModule } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { JobsModule } from './jobs.module';
import { BackgroundJobs } from './background-jobs';
import { BullBackgroundJobs } from './bullmq/bull-background-jobs';
import { DatabaseBackgroundJobs } from './database/database-background-jobs';
import { DatabaseJobsRepository } from './database/database-jobs.repository';

describe('JobsModule.forRoot', () => {
  const configured = process.env.STATE_BACKEND;

  // forRoot waits for the env to be loaded, as PlatformModule loads it first.
  beforeAll(() => ConfigModule.forRoot({ ignoreEnvFile: true }));

  afterEach(() => {
    if (configured === undefined) delete process.env.STATE_BACKEND;
    else process.env.STATE_BACKEND = configured;
  });

  it('keeps the BullMQ queues on Redis by default', async () => {
    delete process.env.STATE_BACKEND;

    const jobs = await JobsModule.forRoot();

    expect(jobs.global).toBe(true);
    expect(jobs.imports).toHaveLength(2);
    expect(jobs.providers).toEqual([{ provide: BackgroundJobs, useClass: BullBackgroundJobs }]);
    expect(jobs.exports).toEqual([BullModule, BackgroundJobs]);
  });

  it('loads no BullMQ module, connection or queue with STATE_BACKEND=database', async () => {
    process.env.STATE_BACKEND = 'database';

    const jobs = await JobsModule.forRoot();

    expect(jobs.global).toBe(true);
    expect(jobs.imports).toBeUndefined();
    expect(jobs.providers).toEqual([
      DatabaseJobsRepository,
      { provide: BackgroundJobs, useClass: DatabaseBackgroundJobs },
    ]);
    expect(jobs.exports).toEqual([BackgroundJobs, DatabaseJobsRepository]);
  });

  it('refuses an unknown backend instead of falling back to one', async () => {
    process.env.STATE_BACKEND = 'memory';

    await expect(JobsModule.forRoot()).rejects.toThrow('Unknown STATE_BACKEND "memory"');
  });
});
