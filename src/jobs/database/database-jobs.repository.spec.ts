import { Prisma } from '../../generated/prisma/client';
import { JobQueue } from '../job-queues';
import { ClaimedJob, DatabaseJobsRepository, LEASE_EXPIRED_REASON } from './database-jobs.repository';
import { newJob } from './job-rules';

const NOW = new Date('2026-12-24T10:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

function fakePrisma() {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(),
    backgroundJob: {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    jobSchedule: {
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
  };
  // The interactive transaction runs on the same fake client.
  prisma.$transaction.mockImplementation((work: (tx: typeof prisma) => Promise<unknown>) => work(prisma));
  return prisma;
}

function build() {
  const prisma = fakePrisma();
  return { prisma, repository: new DatabaseJobsRepository(prisma as never) };
}

/** The SQL of the nth raw query, its parameters as ?, and the parameters. */
function rawQuery(prisma: ReturnType<typeof fakePrisma>, call = 0): { sql: string; params: unknown[] } {
  const [strings, ...params] = prisma.$queryRaw.mock.calls[call] as [TemplateStringsArray, ...unknown[]];
  return { sql: strings.join('?'), params };
}

const claimed = (overrides: Partial<ClaimedJob> = {}): ClaimedJob => ({
  queue: JobQueue.NOTIFICATIONS,
  id: 'evt1',
  name: 'order.placed.v1',
  data: { orderId: 'o1' },
  attemptsMade: 0,
  maxAttempts: 6,
  backoffDelayMs: 5_000,
  removeOnComplete: { age: 7 * 24 * 60 * 60 },
  removeOnFail: { age: 30 * 24 * 60 * 60 },
  createdAt: new Date('2026-12-24T09:59:00.000Z'),
  leaseToken: 'lease-1',
  ...overrides,
});

const held = { queue: JobQueue.NOTIFICATIONS, id: 'evt1', status: 'ACTIVE', leaseToken: 'lease-1' };

describe('DatabaseJobsRepository', () => {
  it('stores a new job once: adding the same id again is skipped by the database', async () => {
    const { prisma, repository } = build();
    const job = newJob(JobQueue.NOTIFICATIONS, 'sms.ready_for_pickup.v1', { to: 'x' }, { jobId: 'j1' }, NOW, () => '');

    await repository.insert({ ...job, removeOnComplete: true, removeOnFail: null });

    expect(prisma.backgroundJob.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          queue: 'notifications',
          id: 'j1',
          removeOnComplete: true,
          removeOnFail: Prisma.DbNull,
        }),
      ],
      skipDuplicates: true,
    });
  });

  describe('claim', () => {
    it("locks the queue's due jobs with SKIP LOCKED, in portable SQL", async () => {
      const { prisma, repository } = build();

      await expect(repository.claim(JobQueue.WEBHOOKS, 2, NOW)).resolves.toEqual([]);

      const { sql, params } = rawQuery(prisma);
      expect(sql).toContain(`"status" = 'WAITING'`);
      expect(sql).toContain('"runAt" <= ?');
      expect(sql).toContain('FOR UPDATE SKIP LOCKED');
      expect(sql).not.toMatch(/::|interval/i);
      expect(params).toEqual([JobQueue.WEBHOOKS, NOW, 2]);
      expect(prisma.backgroundJob.updateMany).not.toHaveBeenCalled();
    });

    it('moves the locked jobs to ACTIVE under one new lease, conditionally, and returns them with it', async () => {
      const { prisma, repository } = build();
      prisma.$queryRaw.mockResolvedValue([{ id: 'evt1' }, { id: 'evt2' }]);
      prisma.backgroundJob.findMany.mockImplementation(({ where }: { where: { leaseToken: string } }) =>
        Promise.resolve([
          { ...claimed(), leaseToken: where.leaseToken },
          { ...claimed({ id: 'evt2' }), leaseToken: where.leaseToken },
        ]),
      );

      const jobs = await repository.claim(JobQueue.NOTIFICATIONS, 2, NOW);

      const [{ where, data }] = prisma.backgroundJob.updateMany.mock.calls[0];
      expect(where).toEqual({ queue: JobQueue.NOTIFICATIONS, id: { in: ['evt1', 'evt2'] }, status: 'WAITING' });
      expect(data).toEqual({
        status: 'ACTIVE',
        leaseToken: expect.stringMatching(/^[0-9a-f-]{36}$/),
        leaseUntil: new Date('2026-12-24T10:01:00.000Z'),
      });
      expect(jobs.map((job) => [job.id, job.leaseToken])).toEqual([
        ['evt1', data.leaseToken],
        ['evt2', data.leaseToken],
      ]);
    });
  });

  it('renews only the leases of the claims still running', async () => {
    const { prisma, repository } = build();

    await repository.renewLeases(['lease-1', 'lease-2'], NOW);

    expect(prisma.backgroundJob.updateMany).toHaveBeenCalledWith({
      where: { status: 'ACTIVE', leaseToken: { in: ['lease-1', 'lease-2'] } },
      data: { leaseUntil: new Date('2026-12-24T10:01:00.000Z') },
    });
  });

  describe('complete', () => {
    it('keeps a completed job for its retention age, while the claim still holds it', async () => {
      const { prisma, repository } = build();

      await expect(repository.complete(claimed({ attemptsMade: 2 }), NOW)).resolves.toBe(true);

      expect(prisma.backgroundJob.updateMany).toHaveBeenCalledWith({
        where: held,
        data: {
          status: 'COMPLETED',
          attemptsMade: 3,
          finishedAt: NOW,
          expiresAt: new Date(NOW.getTime() + 7 * DAY_MS),
          leaseToken: null,
          leaseUntil: null,
        },
      });
    });

    it('deletes a job kept with removeOnComplete true (a token or a code) at once', async () => {
      const { prisma, repository } = build();

      await expect(repository.complete(claimed({ removeOnComplete: true }), NOW)).resolves.toBe(true);

      expect(prisma.backgroundJob.deleteMany).toHaveBeenCalledWith({ where: held });
      expect(prisma.backgroundJob.updateMany).not.toHaveBeenCalled();
    });

    it("keeps only the queue's newest completed jobs under count retention", async () => {
      const { prisma, repository } = build();
      const oldestKept = new Date('2026-12-20T00:00:00.000Z');
      prisma.backgroundJob.findFirst.mockResolvedValue({ finishedAt: oldestKept });

      await repository.complete(claimed({ queue: JobQueue.MAINTENANCE, removeOnComplete: { count: 200 } }), NOW);

      expect(prisma.backgroundJob.findFirst).toHaveBeenCalledWith({
        where: { queue: JobQueue.MAINTENANCE, status: 'COMPLETED' },
        orderBy: { finishedAt: 'desc' },
        skip: 199,
        select: { finishedAt: true },
      });
      expect(prisma.backgroundJob.deleteMany).toHaveBeenCalledWith({
        where: { queue: JobQueue.MAINTENANCE, status: 'COMPLETED', finishedAt: { lt: oldestKept } },
      });
    });

    it('reports a job whose lease was lost, and trims nothing', async () => {
      const { prisma, repository } = build();
      prisma.backgroundJob.updateMany.mockResolvedValue({ count: 0 });

      await expect(repository.complete(claimed({ removeOnComplete: { count: 200 } }), NOW)).resolves.toBe(false);
      expect(prisma.backgroundJob.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('fail', () => {
    it('puts a job with attempts left back to waiting after the backoff, with its error', async () => {
      const { prisma, repository } = build();

      await expect(repository.fail(claimed({ attemptsMade: 1 }), 'x'.repeat(1_500), NOW)).resolves.toEqual({
        status: 'WAITING',
        attemptsMade: 2,
        runAt: new Date('2026-12-24T10:00:10.000Z'),
      });

      expect(prisma.backgroundJob.updateMany).toHaveBeenCalledWith({
        where: held,
        data: {
          attemptsMade: 2,
          lastError: 'x'.repeat(1_000),
          leaseToken: null,
          leaseUntil: null,
          status: 'WAITING',
          runAt: new Date('2026-12-24T10:00:10.000Z'),
        },
      });
    });

    it('fails a job for good on its last attempt, kept for its failed retention', async () => {
      const { prisma, repository } = build();

      await expect(repository.fail(claimed({ attemptsMade: 5 }), 'boom', NOW)).resolves.toEqual({
        status: 'FAILED',
        attemptsMade: 6,
      });

      expect(prisma.backgroundJob.updateMany).toHaveBeenCalledWith({
        where: held,
        data: {
          attemptsMade: 6,
          lastError: 'boom',
          leaseToken: null,
          leaseUntil: null,
          status: 'FAILED',
          finishedAt: NOW,
          expiresAt: new Date(NOW.getTime() + 30 * DAY_MS),
        },
      });
    });

    it('returns null when the claim had lost the job', async () => {
      const { prisma, repository } = build();
      prisma.backgroundJob.updateMany.mockResolvedValue({ count: 0 });

      await expect(repository.fail(claimed(), 'boom', NOW)).resolves.toBeNull();
    });
  });

  describe('reclaimExpired', () => {
    it('locks lapsed leases with SKIP LOCKED and leaves the claims this process still runs', async () => {
      const { prisma, repository } = build();
      prisma.$queryRaw.mockResolvedValue([
        { queue: 'notifications', id: 'mine', leaseToken: 'running-here' },
        { queue: 'notifications', id: 'evt1', leaseToken: 'lease-1' },
      ]);
      prisma.backgroundJob.findMany.mockResolvedValue([claimed()]);

      const reclaimed = await repository.reclaimExpired(NOW, new Set(['running-here']));

      const { sql, params } = rawQuery(prisma);
      expect(sql).toContain(`"status" = 'ACTIVE' AND "leaseUntil" < ?`);
      expect(sql).toContain('FOR UPDATE SKIP LOCKED');
      expect(params[0]).toBe(NOW);
      expect(prisma.backgroundJob.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { OR: [{ queue: 'notifications', id: 'evt1' }] } }),
      );
      expect(reclaimed.requeued).toEqual([expect.objectContaining({ id: 'evt1', attemptsMade: 1 })]);
      expect(prisma.backgroundJob.updateMany).toHaveBeenCalledWith({
        where: held,
        data: expect.objectContaining({
          status: 'WAITING',
          runAt: NOW,
          attemptsMade: 1,
          lastError: LEASE_EXPIRED_REASON,
        }),
      });
    });

    it('fails a job whose lost attempt was its last', async () => {
      const { prisma, repository } = build();
      prisma.$queryRaw.mockResolvedValue([{ queue: 'maintenance', id: 'tick', leaseToken: 'lease-1' }]);
      prisma.backgroundJob.findMany.mockResolvedValue([
        claimed({ queue: JobQueue.MAINTENANCE, id: 'tick', maxAttempts: 1, removeOnFail: { age: 60 } }),
      ]);

      const reclaimed = await repository.reclaimExpired(NOW, new Set());

      expect(reclaimed).toEqual({ requeued: [], failed: [expect.objectContaining({ id: 'tick', attemptsMade: 1 })] });
      expect(prisma.backgroundJob.updateMany).toHaveBeenCalledWith({
        where: { queue: JobQueue.MAINTENANCE, id: 'tick', status: 'ACTIVE', leaseToken: 'lease-1' },
        data: expect.objectContaining({
          status: 'FAILED',
          finishedAt: NOW,
          expiresAt: new Date(NOW.getTime() + 60_000),
        }),
      });
    });

    it('reads nothing more when every lapsed lease is its own', async () => {
      const { prisma, repository } = build();
      prisma.$queryRaw.mockResolvedValue([{ queue: 'notifications', id: 'mine', leaseToken: 'running-here' }]);

      await expect(repository.reclaimExpired(NOW, new Set(['running-here']))).resolves.toEqual({
        requeued: [],
        failed: [],
      });
      expect(prisma.backgroundJob.findMany).not.toHaveBeenCalled();
    });
  });

  describe('enqueueDueSchedules', () => {
    const tick = new Date('2026-12-24T09:55:00.000Z');

    it('adds the tick job named after the tick and moves the schedule to its next tick after now', async () => {
      const { prisma, repository } = build();
      prisma.$queryRaw.mockResolvedValue([
        { name: 'payments.sweep', queue: 'maintenance', pattern: '*/5 * * * *', nextRunAt: tick },
      ]);

      await expect(repository.enqueueDueSchedules(NOW)).resolves.toEqual(['payments.sweep:2026-12-24T09:55:00.000Z']);

      const { sql } = rawQuery(prisma);
      expect(sql).toContain('FROM "JobSchedule"');
      expect(sql).toContain('FOR UPDATE SKIP LOCKED');
      expect(prisma.jobSchedule.updateMany).toHaveBeenCalledWith({
        where: { name: 'payments.sweep', nextRunAt: tick },
        data: { nextRunAt: new Date('2026-12-24T10:05:00.000Z'), lastRunAt: tick },
      });
      expect(prisma.backgroundJob.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            queue: 'maintenance',
            id: 'payments.sweep:2026-12-24T09:55:00.000Z',
            name: 'payments.sweep',
            data: {},
            maxAttempts: 1,
            removeOnComplete: { count: 200 },
          }),
        ],
        skipDuplicates: true,
      });
    });

    it('adds nothing when another process moved the schedule first', async () => {
      const { prisma, repository } = build();
      prisma.$queryRaw.mockResolvedValue([
        { name: 'payments.sweep', queue: 'maintenance', pattern: '*/5 * * * *', nextRunAt: tick },
      ]);
      prisma.jobSchedule.updateMany.mockResolvedValue({ count: 0 });

      await expect(repository.enqueueDueSchedules(NOW)).resolves.toEqual([]);
      expect(prisma.backgroundJob.createMany).not.toHaveBeenCalled();
    });
  });

  describe('replaceSchedules', () => {
    it('adds missing schedules, restarts a changed one from now and deletes retired ones', async () => {
      const { prisma, repository } = build();
      prisma.jobSchedule.findMany.mockResolvedValue([{ name: 'inventory.check-low-stock' }]);

      await expect(
        repository.replaceSchedules(JobQueue.MAINTENANCE, { 'payments.sweep': '*/5 * * * *' }, NOW),
      ).resolves.toEqual(['inventory.check-low-stock']);

      const sweep = { name: 'payments.sweep', queue: 'maintenance', pattern: '*/5 * * * *' };
      const next = new Date('2026-12-24T10:05:00.000Z');
      expect(prisma.jobSchedule.createMany).toHaveBeenCalledWith({
        data: [{ ...sweep, nextRunAt: next }],
        skipDuplicates: true,
      });
      expect(prisma.jobSchedule.updateMany).toHaveBeenCalledWith({
        where: {
          name: 'payments.sweep',
          OR: [{ pattern: { not: '*/5 * * * *' } }, { queue: { not: 'maintenance' } }],
        },
        data: { pattern: '*/5 * * * *', queue: 'maintenance', nextRunAt: next },
      });
      expect(prisma.jobSchedule.deleteMany).toHaveBeenCalledWith({
        where: { queue: 'maintenance', name: { in: ['inventory.check-low-stock'] } },
      });
    });

    it('refuses an invalid pattern before writing anything', async () => {
      const { prisma, repository } = build();

      await expect(repository.replaceSchedules(JobQueue.MAINTENANCE, { broken: '* * *' }, NOW)).rejects.toThrow(
        'must have 5 fields',
      );
      expect(prisma.jobSchedule.createMany).not.toHaveBeenCalled();
    });
  });

  it('retries and removes only a job that is still failed', async () => {
    const { prisma, repository } = build();
    prisma.backgroundJob.deleteMany.mockResolvedValue({ count: 0 });

    await expect(repository.retryFailed(JobQueue.WEBHOOKS, 'evt1', NOW)).resolves.toBe(true);
    await expect(repository.removeFailed(JobQueue.WEBHOOKS, 'evt1')).resolves.toBe(false);

    expect(prisma.backgroundJob.updateMany).toHaveBeenCalledWith({
      where: { queue: JobQueue.WEBHOOKS, id: 'evt1', status: 'FAILED' },
      data: { status: 'WAITING', attemptsMade: 0, runAt: NOW, lastError: null, finishedAt: null, expiresAt: null },
    });
    expect(prisma.backgroundJob.deleteMany).toHaveBeenCalledWith({
      where: { queue: JobQueue.WEBHOOKS, id: 'evt1', status: 'FAILED' },
    });
  });

  it('purges finished jobs past their retention', async () => {
    const { prisma, repository } = build();
    prisma.backgroundJob.deleteMany.mockResolvedValue({ count: 4 });

    await expect(repository.purgeExpired(NOW)).resolves.toBe(4);
    expect(prisma.backgroundJob.deleteMany).toHaveBeenCalledWith({ where: { expiresAt: { lt: NOW } } });
  });
});
