import '../helpers/one-process-env';
import { INestApplication, INestApplicationContext } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { EventEmitter } from 'node:events';
import { Server } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import * as request from 'supertest';
import { closeOnSignals, startProcess } from '../../src/process-start';
import { selectProcessRole } from '../../src/process-role';
import { startTelemetry } from '../../src/telemetry';
import { PlatformModule } from '../../src/platform.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { JobQueue } from '../../src/jobs/job-queues';
import { BackgroundJobs } from '../../src/jobs/background-jobs';
import { JobsModule } from '../../src/jobs/jobs.module';
import { MaintenanceJob } from '../../src/worker/maintenance-jobs';
import { DatabaseJobRunner } from '../../src/worker/database-job-runner';
import { MaintenanceScheduler } from '../../src/worker/maintenance.scheduler';
import { WorkerHealthServer } from '../../src/worker/worker-health.server';
import { OutboxRelay } from '../../src/outbox/outbox.relay';
import { NotificationSender } from '../../src/notifications/notification-sender';
import { DevOutboxModule } from '../../src/notifications/dev-outbox/dev-outbox.module';
import { ImportRetentionTask } from '../../src/imports/import-retention.task';
import { THROTTLE_KEY_PREFIX } from '../../src/commons/throttler/rate-limit-storage';
import { StoreFeaturesModule } from '../../src/store-features/store-features.module';
import { CdnModule } from '../../src/cdn/cdn.module';
import { HealthModule } from '../../src/health/health.module';
import { RedisModule } from '../../src/redis/redis.module';
import { SharedStateModule } from '../../src/shared-state/shared-state.module';
import { clearQueues, getQueue, jobState } from '../helpers/worker.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { signInSuperAdmin } from '../helpers/auth.helper';
import { resetDb, seedMinimal } from '../helpers/db.helper';
import { databaseStateBackend, stateProbe } from '../helpers/shared-state.helper';

const IN_FLIGHT_JOB = 'one-process-in-flight';

async function waitUntil(condition: () => Promise<boolean>, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for the condition');
    await sleep(100);
  }
}

// ADR-0019 rules 1 and 2 (P12-C.1): ROLE=all, as Passenger runs it on cPanel, is one Nest application holding the API
// and the background work. It serves GraphQL and the health checks on its only listener, relays and processes the
// events its own requests record, runs due repeatable jobs and, when Passenger stops it, lets the job in flight finish
// before it closes. With either STATE_BACKEND; cPanel runs it with database.
describe('ROLE=all: the API and the background work in one process (e2e)', () => {
  const listening: Server[] = [];
  const listen = Server.prototype.listen;
  let app: INestApplication;
  let prisma: PrismaService;
  let starting: Promise<INestApplicationContext> | undefined;
  let finished = false;
  let closed = false;

  beforeAll(async () => {
    // Through the platform module alone (no API, no background work), so the process starts on a seeded database with
    // no job, schedule or rate limit left by earlier suites.
    const platform = await Test.createTestingModule({ imports: [PlatformModule] }).compile();
    await platform.init();
    await resetDb(platform.get(PrismaService));
    await clearQueues(platform);
    await stateProbe(platform).deletePrefix(`${THROTTLE_KEY_PREFIX}:`);
    await seedMinimal(platform.get(PrismaService));
    await platform.close();
    // A hook that outlived its timeout starts nothing after afterAll: the process would run jobs during later files.
    if (finished) return;

    // Passenger's auto-install mode: the first server to listen becomes the application, a second one is refused.
    Server.prototype.listen = function (this: Server, ...args: unknown[]) {
      if (listening.length > 0 && !listening.includes(this)) {
        throw new Error('listen() was called more than once, which Passenger refuses');
      }
      listening.push(this);
      return (listen as (...listenArgs: unknown[]) => Server).apply(this, args);
    } as typeof Server.prototype.listen;

    // What src/main.ts does: the role from ROLE (or --role=), telemetry from the environment.
    starting = startProcess(selectProcessRole(process.env.ROLE, process.argv), startTelemetry(process.env));
    app = (await starting) as INestApplication;
    prisma = app.get(PrismaService);
    const runner = app.get(DatabaseJobRunner);
    runner.busyPollMs = 50;
    runner.idlePollMs = 200;
  }, 300_000);

  afterAll(async () => {
    finished = true;
    Server.prototype.listen = listen;
    delete (globalThis as { PhusionPassenger?: EventEmitter }).PhusionPassenger;
    jest.restoreAllMocks();
    // Also a process that finished starting after the hook timed out.
    const started = await starting?.catch(() => undefined);
    if (started && !closed) {
      await clearQueues(started);
      await started.close();
    }
  }, 300_000);

  it('serves GraphQL and the health checks on its one listener, with no metrics or worker health server', async () => {
    const live = await request(app.getHttpServer()).get('/health/live').expect(200);
    const ready = await request(app.getHttpServer()).get('/health/ready').expect(200);
    const graphql = await gqlRequest(app, '{ storeFeatures { key enabled } }').expect(200);

    expect(live.body).toMatchObject({ status: 'ok' });
    expect(ready.body).toMatchObject({ status: 'ok', details: { database: { status: 'up' } } });
    if (databaseStateBackend()) expect(ready.body.details).not.toHaveProperty('redis');
    else expect(ready.body.details.redis).toEqual({ status: 'up' });
    expect(graphql.body.errors).toBeUndefined();
    expect(graphql.body.data.storeFeatures.length).toBeGreaterThan(0);
    expect(listening).toEqual([app.getHttpServer()]);
    // Not app.get(): an app NestFactory made exits the process when a lookup throws (abortOnError).
    const modules = [...app.get(ModulesContainer).values()];
    expect(modules.some((module) => module.providers.has(WorkerHealthServer))).toBe(false);
  });

  it('holds the background work in the same application, with each module of this repo built once', async () => {
    expect(app.get(OutboxRelay)).toBeInstanceOf(OutboxRelay);
    expect(app.get(MaintenanceScheduler)).toBeInstanceOf(MaintenanceScheduler);
    // Dynamic modules are told apart by reference: one imported by both the API's and the worker's side with its own
    // forRoot() would be built twice (two feature switch caches and guards, two Redis clients).
    const modules = [...app.get(ModulesContainer).values()].map((module) => module.metatype);
    for (const dynamic of [
      StoreFeaturesModule,
      CdnModule,
      HealthModule,
      JobsModule,
      RedisModule,
      SharedStateModule,
      DevOutboxModule,
    ]) {
      expect([dynamic.name, modules.filter((metatype) => metatype === dynamic).length]).toEqual([dynamic.name, 1]);
    }

    const scheduled = Object.values(MaintenanceJob).sort();
    if (databaseStateBackend()) {
      const schedules = await prisma.jobSchedule.findMany({ select: { name: true } });
      expect(schedules.map(({ name }) => name).sort()).toEqual(scheduled);
    } else {
      for (const queue of Object.values(JobQueue)) {
        await waitUntil(async () => (await getQueue(app, queue).getWorkers()).length > 0, 10_000);
      }
      await expect(getQueue(app, JobQueue.MAINTENANCE).getJobSchedulersCount()).resolves.toBe(scheduled.length);
    }
  });

  it('relays the event an API mutation records and processes its job itself', async () => {
    const ownerToken = await signInSuperAdmin(app);

    // 50 units down to 4, at or below the default threshold of 5: the ledger records inventory.low_stock.v1.
    const adjusted = await gqlRequest(
      app,
      'mutation { adjustVariantStock(input: { variantId: "seed_var1", delta: -46, reason: DAMAGED }) { id } }',
      undefined,
      ownerToken,
    ).expect(200);
    expect(adjusted.body.errors).toBeUndefined();
    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: { type: 'inventory.low_stock.v1', aggregateId: 'seed_var1' },
    });

    // The notifications job keeps it as a pending staff alert.
    await waitUntil(async () => (await jobState(app, JobQueue.NOTIFICATIONS, event.id)) === 'completed');
    await expect(prisma.outboxEvent.findUniqueOrThrow({ where: { id: event.id } })).resolves.toMatchObject({
      publishedAt: expect.any(Date),
      attempts: 1,
    });
    await expect(prisma.lowStockAlert.findUnique({ where: { eventId: event.id } })).resolves.toMatchObject({
      variantId: 'seed_var1',
      status: 'PENDING',
      availableAtAlert: 4,
    });
  });

  it('runs a repeatable job when its tick is due', async () => {
    const purge = jest.spyOn(app.get(ImportRetentionTask), 'purge');

    if (databaseStateBackend()) {
      const schedule = await prisma.jobSchedule.findUniqueOrThrow({ where: { name: MaintenanceJob.PurgeImports } });
      // The daily tick before the next one, missed: the process fires it once.
      const tick = new Date(schedule.nextRunAt.getTime() - 24 * 60 * 60 * 1000);
      await prisma.jobSchedule.update({ where: { name: MaintenanceJob.PurgeImports }, data: { nextRunAt: tick } });
      const tickJob = `${MaintenanceJob.PurgeImports}:${tick.toISOString()}`;
      await waitUntil(async () => (await jobState(app, JobQueue.MAINTENANCE, tickJob)) === 'completed');
      await expect(
        prisma.jobSchedule.findUniqueOrThrow({ where: { name: MaintenanceJob.PurgeImports } }),
      ).resolves.toMatchObject({ lastRunAt: tick });
    } else {
      // A cron tick is hours away: the same scheduler ticking every second instead.
      const queue = getQueue(app, JobQueue.MAINTENANCE);
      await queue.upsertJobScheduler(
        MaintenanceJob.PurgeImports,
        { every: 1_000 },
        { name: MaintenanceJob.PurgeImports },
      );
      await waitUntil(async () =>
        (await queue.getJobs(['completed'])).some((job) => job.name === MaintenanceJob.PurgeImports),
      );
      await queue.removeJobScheduler(MaintenanceJob.PurgeImports);
    }

    expect(purge).toHaveBeenCalled();
  });

  it('lets the job in flight finish when Passenger stops it, then closes', async () => {
    // Nothing else runs, and no schedule outlives the suite.
    await clearQueues(app);
    const passenger = new EventEmitter();
    (globalThis as { PhusionPassenger?: EventEmitter }).PhusionPassenger = passenger;
    let finishedAtExit: string[] | undefined;
    const finished: string[] = [];
    const exit = jest.spyOn(process, 'exit').mockImplementation((() => {
      finishedAtExit = [...finished];
    }) as never);
    closeOnSignals(app, undefined);

    let started!: () => void;
    const running = new Promise<void>((resolve) => (started = resolve));
    jest.spyOn(app.get(NotificationSender), 'send').mockImplementation(async (_name, _data, jobId) => {
      started();
      await sleep(1_500);
      // The database is still open while the job finishes.
      await prisma.$queryRaw`SELECT 1`;
      finished.push(jobId);
    });
    await app
      .get(BackgroundJobs)
      .add(JobQueue.NOTIFICATIONS, 'order.placed.v1', { eventId: IN_FLIGHT_JOB }, { jobId: IN_FLIGHT_JOB });
    await running;

    // What Passenger's loader does once it has ended the process's stdin.
    passenger.emit('exit');
    await waitUntil(async () => exit.mock.calls.length > 0);
    closed = true;

    expect(exit).toHaveBeenCalledWith(0);
    expect(finishedAtExit).toEqual([IN_FLIGHT_JOB]);
    expect(app.getHttpServer().listening).toBe(false);
    expect(listening).toEqual([app.getHttpServer()]);
  });
});
