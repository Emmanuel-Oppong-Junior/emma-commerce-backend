import '../helpers/database-state-backend';
import { INestApplication, INestApplicationContext } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { setTimeout as sleep } from 'node:timers/promises';
import { PrismaService } from '../../src/prisma/prisma.service';
import { DatabaseJobRunner } from '../../src/worker/database-job-runner';
import { JobQueue } from '../../src/jobs/job-queues';
import { BackgroundJobs, QueueJob } from '../../src/jobs/background-jobs';
import { DatabaseBackgroundJobs } from '../../src/jobs/database/database-background-jobs';
import { MaintenanceJob } from '../../src/worker/maintenance-jobs';
import { NotificationsProcessor } from '../../src/notifications/notifications.processor';
import { PaymentWebhookProcessor } from '../../src/payment/payment-webhook.processor';
import { ImportRetentionTask } from '../../src/imports/import-retention.task';
import { OutboxService } from '../../src/outbox/outbox.service';
import { createTestApp } from '../helpers/app.helper';
import { clearQueues, createTestWorker, waitForWorkerIdle } from '../helpers/worker.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { signInSuperAdmin } from '../helpers/auth.helper';
import { resetDb, seedMinimal } from '../helpers/db.helper';
import { stateProbe } from '../helpers/shared-state.helper';

const FAILED_JOBS = `query ($queue: JobQueue!) {
  failedJobs(queue: $queue) { queue id name attemptsMade maxAttempts failedReason createdAt failedAt }
}`;
const RETRY = `mutation ($queue: JobQueue!, $jobId: ID!) {
  retryFailedJob(queue: $queue, jobId: $jobId) { id name attemptsMade }
}`;
const DISMISS = `mutation ($queue: JobQueue!, $jobId: ID!) {
  dismissFailedJob(queue: $queue, jobId: $jobId) { id name attemptsMade }
}`;

type Processing = { process(job: QueueJob): Promise<unknown> };

async function waitUntil(condition: () => Promise<boolean>, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for the condition');
    await sleep(50);
  }
}

describe('Database job queue, STATE_BACKEND=database (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jobs: BackgroundJobs;
  let workers: INestApplicationContext[] = [];
  let superAdminToken: string;

  const job = (queue: JobQueue, id: string) => prisma.backgroundJob.findUnique({ where: { queue_id: { queue, id } } });

  /** Starts a worker whose runner polls fast, so a test waits milliseconds rather than seconds for each step. */
  async function startWorker(): Promise<INestApplicationContext> {
    const worker = await createTestWorker();
    const runner = worker.get(DatabaseJobRunner);
    runner.busyPollMs = 50;
    runner.idlePollMs = 200;
    workers.push(worker);
    return worker;
  }

  /** Replaces a processor's run in every worker: `run` records the call and decides the outcome. */
  function onProcess(processorClass: new (...args: never[]) => Processing, run: (job: QueueJob) => Promise<void>) {
    for (const worker of workers) jest.spyOn(worker.get<Processing>(processorClass), 'process').mockImplementation(run);
  }

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    jobs = app.get(BackgroundJobs);
    await resetDb(prisma);
    // In a STATE_BACKEND=database run every suite queues here: jobs earlier files left (delayed, or failing on this
    // database) would keep the workers from ever going idle.
    await clearQueues(app);
    await seedMinimal(prisma);
    superAdminToken = await signInSuperAdmin(app);
    await startWorker();
    await startWorker();
    // The seed's catalogue changes reach the maintenance queue through the outbox; let them finish first.
    await waitForWorkerIdle(app, 30_000);
    await clearQueues(app);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await Promise.all(workers.map((worker) => worker.close()));
    await clearQueues(app);
    await prisma.outboxEvent.deleteMany();
    await resetDb(prisma);
    await app.close();
  });

  it('loads no BullMQ queue in the API or the worker and keeps the jobs in the database', () => {
    expect(jobs).toBeInstanceOf(DatabaseBackgroundJobs);
    for (const context of [app, ...workers]) {
      expect(() => context.get(getQueueToken(JobQueue.NOTIFICATIONS))).toThrow();
    }
  });

  it('turns an outbox event into one job, named and keyed by the event, processed once', async () => {
    const runs: QueueJob[] = [];
    onProcess(NotificationsProcessor, async (queued) => void runs.push(queued));
    const outbox = new OutboxService();
    const eventId = await prisma.$transaction((tx) =>
      outbox.record(tx, { type: 'order.placed.v1', aggregateId: 'order_db_1', payload: { orderId: 'order_db_1' } }),
    );

    await waitUntil(async () => (await job(JobQueue.NOTIFICATIONS, eventId))?.status === 'COMPLETED');

    expect(await job(JobQueue.NOTIFICATIONS, eventId)).toMatchObject({
      name: 'order.placed.v1',
      data: { eventId, aggregateId: 'order_db_1', payload: { orderId: 'order_db_1' } },
      attemptsMade: 1,
      maxAttempts: 6,
    });
    expect(runs.map(({ id }) => id)).toEqual([eventId]);
    expect(runs[0]).toMatchObject({ queueName: 'notifications', name: 'order.placed.v1', opts: { attempts: 6 } });

    // The relay publishes it again (it crashed before marking the row): the job already exists, so nothing new runs.
    await prisma.outboxEvent.update({ where: { id: eventId }, data: { publishedAt: null } });
    await waitUntil(
      async () => (await prisma.outboxEvent.findUniqueOrThrow({ where: { id: eventId } })).publishedAt !== null,
    );
    await sleep(500);
    expect(await prisma.backgroundJob.count({ where: { id: eventId } })).toBe(1);
    expect(runs).toHaveLength(1);
  });

  it('processes every event of a backlog exactly once across two workers', async () => {
    const runs: string[] = [];
    onProcess(NotificationsProcessor, async (queued) => {
      await sleep(5);
      runs.push(queued.id!);
    });
    const backlog = 40;
    await prisma.outboxEvent.createMany({
      data: Array.from({ length: backlog }, (_, i) => ({
        type: 'order.placed.v1',
        aggregateId: `order_backlog_${i}`,
        payload: { orderId: `order_backlog_${i}` },
      })),
    });
    const events = await prisma.outboxEvent.findMany({ where: { aggregateId: { startsWith: 'order_backlog_' } } });

    await waitUntil(
      async () =>
        (await prisma.backgroundJob.count({
          where: { id: { in: events.map(({ id }) => id) }, status: 'COMPLETED' },
        })) === backlog,
      30_000,
    );

    expect([...runs].sort()).toEqual(events.map(({ id }) => id).sort());
    const rows = await prisma.backgroundJob.findMany({ where: { id: { in: events.map(({ id }) => id) } } });
    expect(rows.every((row) => row.attemptsMade === 1)).toBe(true);
  });

  it('adds a job id the queue holds only once, before and after it ran', async () => {
    const runs: string[] = [];
    onProcess(NotificationsProcessor, async (queued) => void runs.push(queued.id!));
    const add = () => jobs.add(JobQueue.NOTIFICATIONS, 'order.placed.v1', { eventId: 'same' }, { jobId: 'same-id' });

    await expect(Promise.all([add(), add(), add(), add()])).resolves.toEqual(Array(4).fill('same-id'));
    await waitUntil(async () => (await job(JobQueue.NOTIFICATIONS, 'same-id'))?.status === 'COMPLETED');
    await add();
    await sleep(500);

    expect(await prisma.backgroundJob.count({ where: { id: 'same-id' } })).toBe(1);
    expect(runs).toEqual(['same-id']);
  });

  it('retries a failing job with backoff, fails it, alerts the staff, and lists, retries and dismisses it', async () => {
    const since = new Date();
    await stateProbe(app).delete(['jobs:failed-alert:webhooks']);
    const attemptTimes: number[] = [];
    onProcess(PaymentWebhookProcessor, async () => {
      attemptTimes.push(Date.now());
      throw new Error('Paystack unreachable for kwame.asante@gmail.com');
    });
    const options = { jobId: 'webhook-fails', attempts: 3, backoff: { type: 'exponential' as const, delay: 400 } };
    await jobs.add(JobQueue.WEBHOOKS, 'paystack.webhook.v1', { webhookEventId: 'evt-missing' }, options);

    await waitUntil(async () => (await job(JobQueue.WEBHOOKS, 'webhook-fails'))?.status === 'FAILED');

    expect(await job(JobQueue.WEBHOOKS, 'webhook-fails')).toMatchObject({ attemptsMade: 3, maxAttempts: 3 });
    expect(attemptTimes).toHaveLength(3);
    expect(attemptTimes[1] - attemptTimes[0]).toBeGreaterThanOrEqual(400);
    expect(attemptTimes[2] - attemptTimes[1]).toBeGreaterThanOrEqual(800);
    const alerts = () =>
      prisma.notification.findMany({
        where: { templateKey: 'staff.jobs_failed', dedupeKey: { startsWith: 'jobs-failed:webhooks:' } },
        select: { userId: true, channel: true },
        orderBy: { channel: 'asc' },
      });
    await waitUntil(async () => (await alerts()).length >= 2);
    expect(await alerts()).toEqual([
      { userId: 'seed_super_admin', channel: 'EMAIL' },
      { userId: 'seed_super_admin', channel: 'IN_APP' },
    ]);

    const listed = await gqlRequest(app, FAILED_JOBS, { queue: 'WEBHOOKS' }, superAdminToken).expect(200);
    expect(listed.body.errors).toBeUndefined();
    expect(listed.body.data.failedJobs).toEqual([
      expect.objectContaining({
        queue: 'WEBHOOKS',
        id: 'webhook-fails',
        name: 'paystack.webhook.v1',
        attemptsMade: 3,
        maxAttempts: 3,
        failedReason: 'Paystack unreachable for [email]',
      }),
    ]);
    expect(listed.body.data.failedJobs[0].failedAt).not.toBeNull();

    onProcess(PaymentWebhookProcessor, async () => void attemptTimes.push(Date.now()));
    const retried = await gqlRequest(app, RETRY, { queue: 'WEBHOOKS', jobId: 'webhook-fails' }, superAdminToken);
    expect(retried.body.data.retryFailedJob).toEqual({
      id: 'webhook-fails',
      name: 'paystack.webhook.v1',
      attemptsMade: 3,
    });
    await waitUntil(async () => (await job(JobQueue.WEBHOOKS, 'webhook-fails'))?.status === 'COMPLETED');
    expect(await job(JobQueue.WEBHOOKS, 'webhook-fails')).toMatchObject({ attemptsMade: 1, lastError: null });
    expect(attemptTimes).toHaveLength(4);

    const notFailed = await gqlRequest(app, DISMISS, { queue: 'WEBHOOKS', jobId: 'webhook-fails' }, superAdminToken);
    expect(notFailed.body.errors[0]).toMatchObject({
      message: 'Job "webhook-fails" is completed; only failed jobs can be dismissed',
      extensions: { code: 'CONFLICT', reason: 'INVALID_STATUS_TRANSITION' },
    });

    onProcess(PaymentWebhookProcessor, async () => {
      throw new Error('still failing');
    });
    await jobs.add(JobQueue.WEBHOOKS, 'paystack.webhook.v1', {}, { jobId: 'webhook-dismissed', attempts: 1 });
    await waitUntil(async () => (await job(JobQueue.WEBHOOKS, 'webhook-dismissed'))?.status === 'FAILED');
    const dismissed = await gqlRequest(
      app,
      DISMISS,
      { queue: 'WEBHOOKS', jobId: 'webhook-dismissed' },
      superAdminToken,
    ).expect(200);
    expect(dismissed.body.data.dismissFailedJob).toEqual({
      id: 'webhook-dismissed',
      name: 'paystack.webhook.v1',
      attemptsMade: 1,
    });
    expect(await job(JobQueue.WEBHOOKS, 'webhook-dismissed')).toBeNull();
    const again = await gqlRequest(app, DISMISS, { queue: 'WEBHOOKS', jobId: 'webhook-dismissed' }, superAdminToken);
    expect(again.body.errors[0].extensions.code).toBe('NOT_FOUND');
    const audits = await prisma.auditLog.findMany({
      where: { entity: 'FailedJob', entityId: { startsWith: 'webhooks' }, createdAt: { gte: since } },
      orderBy: { createdAt: 'asc' },
    });
    expect(audits.map(({ action, entityId }) => [action, entityId])).toEqual([
      ['VIEW', 'webhooks'],
      ['RETRY', 'webhooks:webhook-fails'],
      ['DISMISS', 'webhooks:webhook-dismissed'],
    ]);
  });

  it('takes back a job whose lease ran out: the lost attempt counts and the job runs again', async () => {
    const runs: QueueJob[] = [];
    onProcess(NotificationsProcessor, async (queued) => void runs.push(queued));
    const lapsed = (id: string, maxAttempts: number) => ({
      queue: JobQueue.NOTIFICATIONS,
      id,
      name: 'order.placed.v1',
      data: { eventId: id },
      status: 'ACTIVE' as const,
      maxAttempts,
      runAt: new Date(Date.now() - 120_000),
      leaseToken: 'process-that-died',
      leaseUntil: new Date(Date.now() - 1_000),
    });
    await prisma.backgroundJob.createMany({ data: [lapsed('lease-lapsed', 3), lapsed('lease-lapsed-last', 1)] });

    await waitUntil(async () => (await job(JobQueue.NOTIFICATIONS, 'lease-lapsed'))?.status === 'COMPLETED');
    await waitUntil(async () => (await job(JobQueue.NOTIFICATIONS, 'lease-lapsed-last'))?.status === 'FAILED');

    expect(await job(JobQueue.NOTIFICATIONS, 'lease-lapsed')).toMatchObject({ attemptsMade: 2, leaseToken: null });
    expect(await job(JobQueue.NOTIFICATIONS, 'lease-lapsed-last')).toMatchObject({
      attemptsMade: 1,
      lastError: expect.stringContaining('Lease expired'),
    });
    expect(runs.map(({ id, attemptsMade }) => [id, attemptsMade])).toEqual([['lease-lapsed', 1]]);
  });

  it('fires a due schedule tick once across two workers and moves the schedule to its next tick', async () => {
    const purges = workers.map((worker) => jest.spyOn(worker.get(ImportRetentionTask), 'purge').mockResolvedValue(0));
    await expect(
      jobs.replaceSchedules(JobQueue.MAINTENANCE, {
        [MaintenanceJob.PurgeImports]: { pattern: '25 4 * * *', tz: 'UTC' },
      }),
    ).resolves.toEqual([]);
    const scheduled = await prisma.jobSchedule.findUniqueOrThrow({ where: { name: MaintenanceJob.PurgeImports } });
    expect(scheduled.nextRunAt.getTime()).toBeGreaterThan(Date.now());
    expect(scheduled.nextRunAt.toISOString()).toMatch(/T04:25:00\.000Z$/);

    const tick = new Date(scheduled.nextRunAt.getTime() - 24 * 60 * 60 * 1000);
    await prisma.jobSchedule.update({ where: { name: MaintenanceJob.PurgeImports }, data: { nextRunAt: tick } });
    const tickJob = `${MaintenanceJob.PurgeImports}:${tick.toISOString()}`;
    await waitUntil(async () => (await job(JobQueue.MAINTENANCE, tickJob))?.status === 'COMPLETED');
    await sleep(1_000);

    expect(await prisma.backgroundJob.count({ where: { name: MaintenanceJob.PurgeImports } })).toBe(1);
    expect(purges.reduce((total, spy) => total + spy.mock.calls.length, 0)).toBe(1);
    await expect(
      prisma.jobSchedule.findUniqueOrThrow({ where: { name: MaintenanceJob.PurgeImports } }),
    ).resolves.toMatchObject({ nextRunAt: scheduled.nextRunAt, lastRunAt: tick });
    await expect(jobs.replaceSchedules(JobQueue.MAINTENANCE, {})).resolves.toEqual([MaintenanceJob.PurgeImports]);
  });

  it('waits for the job in flight when a worker shuts down', async () => {
    const [first, second] = workers;
    await second.close();
    workers = [first];
    const finished: string[] = [];
    onProcess(NotificationsProcessor, async (queued) => {
      await sleep(1_500);
      finished.push(queued.id!);
    });
    await jobs.add(JobQueue.NOTIFICATIONS, 'order.placed.v1', { eventId: 'in-flight' }, { jobId: 'in-flight' });
    await waitUntil(async () => (await job(JobQueue.NOTIFICATIONS, 'in-flight'))?.status === 'ACTIVE');

    await first.close();
    workers = [];

    expect(finished).toEqual(['in-flight']);
    expect(await job(JobQueue.NOTIFICATIONS, 'in-flight')).toMatchObject({ status: 'COMPLETED', attemptsMade: 1 });
  });
});
