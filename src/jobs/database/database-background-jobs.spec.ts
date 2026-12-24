import { JobQueue } from '../job-queues';
import { MAINTENANCE_SCHEDULES } from '../../worker/maintenance-jobs';
import { DatabaseBackgroundJobs } from './database-background-jobs';

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'evt1',
  name: 'order.placed.v1',
  status: 'FAILED',
  runAt: new Date('2026-12-24T10:00:00Z'),
  attemptsMade: 6,
  maxAttempts: 6,
  lastError: 'Email not delivered',
  createdAt: new Date('2026-12-24T09:59:00Z'),
  finishedAt: new Date('2026-12-24T10:05:00Z'),
  ...overrides,
});

function build() {
  const repository = {
    insert: jest.fn().mockResolvedValue(undefined),
    find: jest.fn(),
    findFailed: jest.fn(),
    retryFailed: jest.fn().mockResolvedValue(true),
    removeFailed: jest.fn().mockResolvedValue(true),
    countByStatus: jest.fn(),
    replaceSchedules: jest.fn().mockResolvedValue([]),
  };
  return { jobs: new DatabaseBackgroundJobs(repository as never), repository };
}

describe('DatabaseBackgroundJobs', () => {
  describe('add', () => {
    it("stores the job under the caller's id with the queue's defaults and returns the id", async () => {
      const { jobs, repository } = build();

      await expect(
        jobs.add(JobQueue.WEBHOOKS, 'paystack.webhook.v1', { webhookEventId: 'evt1' }, { jobId: 'evt1' }),
      ).resolves.toBe('evt1');

      expect(repository.insert).toHaveBeenCalledWith({
        queue: JobQueue.WEBHOOKS,
        id: 'evt1',
        name: 'paystack.webhook.v1',
        data: { webhookEventId: 'evt1' },
        maxAttempts: 8,
        backoffDelayMs: 5_000,
        removeOnComplete: { age: 7 * 24 * 60 * 60 },
        removeOnFail: { age: 30 * 24 * 60 * 60 },
        runAt: expect.any(Date),
      });
    });

    it('gives a job without an id a fresh uuid', async () => {
      const { jobs } = build();

      const [first, second] = await Promise.all([
        jobs.add(JobQueue.MAINTENANCE, 'analytics.rebuild', { from: '2026-01-01', to: '2026-02-01' }),
        jobs.add(JobQueue.MAINTENANCE, 'analytics.rebuild', { from: '2026-01-01', to: '2026-02-01' }),
      ]);

      expect(first).toMatch(/^[0-9a-f-]{36}$/);
      expect(second).not.toBe(first);
    });

    it('lets a storage failure reach the caller', async () => {
      const { jobs, repository } = build();
      repository.insert.mockRejectedValue(new Error('connection lost'));

      await expect(jobs.add(JobQueue.NOTIFICATIONS, 'email.welcome.v1', {})).rejects.toThrow('connection lost');
    });
  });

  it('reads a job as operators see it, a waiting job not yet due as delayed', async () => {
    const { jobs, repository } = build();
    repository.find
      .mockResolvedValueOnce(row({ status: 'WAITING', runAt: new Date(Date.now() + 60_000), lastError: null }))
      .mockResolvedValueOnce(null);

    await expect(jobs.find(JobQueue.NOTIFICATIONS, 'evt1')).resolves.toEqual({
      id: 'evt1',
      name: 'order.placed.v1',
      state: 'delayed',
      attemptsMade: 6,
      maxAttempts: 6,
      failedReason: undefined,
      createdAt: new Date('2026-12-24T09:59:00Z'),
      finishedAt: new Date('2026-12-24T10:05:00Z'),
    });
    await expect(jobs.find(JobQueue.NOTIFICATIONS, 'nope')).resolves.toBeNull();
    expect(repository.find).toHaveBeenCalledWith(JobQueue.NOTIFICATIONS, 'evt1');
  });

  it('lists the failed jobs with their last error', async () => {
    const { jobs, repository } = build();
    repository.findFailed.mockResolvedValue([row()]);

    await expect(jobs.failed(JobQueue.NOTIFICATIONS, 20)).resolves.toEqual([
      expect.objectContaining({ id: 'evt1', state: 'failed', failedReason: 'Email not delivered' }),
    ]);
    expect(repository.findFailed).toHaveBeenCalledWith(JobQueue.NOTIFICATIONS, 20);
  });

  it('retries and removes failed jobs through conditional writes', async () => {
    const { jobs, repository } = build();
    repository.removeFailed.mockResolvedValue(false);

    await expect(jobs.retryFailed(JobQueue.WEBHOOKS, 'evt1')).resolves.toBe(true);
    await expect(jobs.removeFailed(JobQueue.WEBHOOKS, 'evt2')).resolves.toBe(false);

    expect(repository.retryFailed).toHaveBeenCalledWith(JobQueue.WEBHOOKS, 'evt1', expect.any(Date));
    expect(repository.removeFailed).toHaveBeenCalledWith(JobQueue.WEBHOOKS, 'evt2');
  });

  it('counts the states BullMQ names, waiting jobs not yet due as delayed', async () => {
    const { jobs, repository } = build();
    repository.countByStatus.mockResolvedValue({ byStatus: { WAITING: 5, ACTIVE: 1, FAILED: 2 }, notDue: 3 });

    await expect(jobs.count(JobQueue.IMPORTS, ['waiting', 'active', 'delayed', 'failed'])).resolves.toEqual({
      waiting: 2,
      active: 1,
      delayed: 3,
      failed: 2,
    });
  });

  it('never counts fewer than no waiting jobs when one fell due between its two reads', async () => {
    const { jobs, repository } = build();
    repository.countByStatus.mockResolvedValue({ byStatus: { WAITING: 1 }, notDue: 2 });

    await expect(jobs.count(JobQueue.IMPORTS, ['waiting'])).resolves.toEqual({ waiting: 0 });
  });

  it('replaces the schedules with their cron patterns', async () => {
    const { jobs, repository } = build();
    repository.replaceSchedules.mockResolvedValue(['inventory.check-low-stock']);

    await expect(jobs.replaceSchedules(JobQueue.MAINTENANCE, MAINTENANCE_SCHEDULES)).resolves.toEqual([
      'inventory.check-low-stock',
    ]);

    const [queue, patterns] = repository.replaceSchedules.mock.calls[0];
    expect(queue).toBe(JobQueue.MAINTENANCE);
    expect(patterns).toEqual(
      Object.fromEntries(Object.entries(MAINTENANCE_SCHEDULES).map(([name, { pattern }]) => [name, pattern])),
    );
  });
});
