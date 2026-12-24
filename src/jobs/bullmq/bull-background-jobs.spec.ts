import { JobQueue } from '../job-queues';
import { MAINTENANCE_SCHEDULES, MaintenanceJob } from '../../worker/maintenance-jobs';
import { BullBackgroundJobs } from './bull-background-jobs';

const bullJob = (overrides: Record<string, unknown> = {}) => ({
  id: 'evt1',
  name: 'order.placed.v1',
  attemptsMade: 6,
  opts: { attempts: 6 },
  failedReason: 'Email not delivered: Order Confirmed | rate_limit_exceeded for kwame.asante@gmail.com',
  timestamp: Date.UTC(2026, 10, 20, 8, 0, 0),
  finishedOn: Date.UTC(2026, 10, 20, 8, 5, 0),
  data: { to: 'kwame.asante@gmail.com', resetToken: 'secret-token' },
  getState: jest.fn().mockResolvedValue('failed'),
  retry: jest.fn().mockResolvedValue(undefined),
  remove: jest.fn().mockResolvedValue(undefined),
  ...overrides,
});

function build() {
  const queue = () => ({
    add: jest.fn().mockResolvedValue({ id: 'job-1' }),
    getFailed: jest.fn().mockResolvedValue([]),
    getJob: jest.fn(),
    getJobCounts: jest.fn(),
    upsertJobScheduler: jest.fn().mockResolvedValue({}),
    getJobSchedulers: jest.fn().mockResolvedValue([]),
    removeJobScheduler: jest.fn().mockResolvedValue(true),
  });
  const queues = { notifications: queue(), webhooks: queue(), maintenance: queue(), imports: queue() };
  const jobs = new BullBackgroundJobs(
    queues.notifications as never,
    queues.webhooks as never,
    queues.maintenance as never,
    queues.imports as never,
  );
  return { jobs, queues };
}

describe('BullBackgroundJobs', () => {
  it("adds to the named queue with the caller's options and returns the job id", async () => {
    const { jobs, queues } = build();

    await expect(
      jobs.add(JobQueue.WEBHOOKS, 'paystack.webhook.v1', { webhookEventId: 'evt1' }, { jobId: 'evt1' }),
    ).resolves.toBe('job-1');

    expect(queues.webhooks.add).toHaveBeenCalledWith(
      'paystack.webhook.v1',
      { webhookEventId: 'evt1' },
      { jobId: 'evt1' },
    );
    expect(queues.notifications.add).not.toHaveBeenCalled();
  });

  it("lists the queue's newest failed jobs as snapshots, without their data", async () => {
    const { jobs, queues } = build();
    queues.notifications.getFailed.mockResolvedValue([bullJob()]);

    const failed = await jobs.failed(JobQueue.NOTIFICATIONS, 20);

    expect(queues.notifications.getFailed).toHaveBeenCalledWith(0, 19);
    expect(failed).toEqual([
      {
        id: 'evt1',
        name: 'order.placed.v1',
        state: 'failed',
        attemptsMade: 6,
        maxAttempts: 6,
        failedReason: 'Email not delivered: Order Confirmed | rate_limit_exceeded for kwame.asante@gmail.com',
        createdAt: new Date('2026-11-20T08:00:00.000Z'),
        finishedAt: new Date('2026-11-20T08:05:00.000Z'),
      },
    ]);
    expect(JSON.stringify(failed)).not.toContain('secret-token');
  });

  it('reads one job with its state, and nothing for an unknown one', async () => {
    const { jobs, queues } = build();
    queues.maintenance.getJob
      .mockResolvedValueOnce(bullJob({ getState: jest.fn().mockResolvedValue('completed'), opts: {} }))
      .mockResolvedValueOnce(undefined);

    await expect(jobs.find(JobQueue.MAINTENANCE, 'evt1')).resolves.toMatchObject({
      state: 'completed',
      maxAttempts: 1,
    });
    await expect(jobs.find(JobQueue.MAINTENANCE, 'nope')).resolves.toBeNull();
  });

  it('retries a failed job with its attempts reset', async () => {
    const { jobs, queues } = build();
    const job = bullJob();
    queues.notifications.getJob.mockResolvedValue(job);

    await expect(jobs.retryFailed(JobQueue.NOTIFICATIONS, 'evt1')).resolves.toBe(true);

    expect(queues.notifications.getJob).toHaveBeenCalledWith('evt1');
    expect(job.retry).toHaveBeenCalledWith('failed', { resetAttemptsMade: true });
  });

  it('removes a failed job', async () => {
    const { jobs, queues } = build();
    const job = bullJob();
    queues.maintenance.getJob.mockResolvedValue(job);

    await expect(jobs.removeFailed(JobQueue.MAINTENANCE, 'evt1')).resolves.toBe(true);

    expect(job.remove).toHaveBeenCalled();
  });

  it('retries or removes nothing when the job is gone', async () => {
    const { jobs, queues } = build();
    queues.webhooks.getJob.mockResolvedValue(undefined);

    await expect(jobs.retryFailed(JobQueue.WEBHOOKS, 'gone')).resolves.toBe(false);
    await expect(jobs.removeFailed(JobQueue.WEBHOOKS, 'gone')).resolves.toBe(false);
  });

  it('counts the requested states', async () => {
    const { jobs, queues } = build();
    queues.imports.getJobCounts.mockResolvedValue({ waiting: 3, failed: 1 });

    await expect(jobs.count(JobQueue.IMPORTS, ['waiting', 'failed'])).resolves.toEqual({ waiting: 3, failed: 1 });
    expect(queues.imports.getJobCounts).toHaveBeenCalledWith('waiting', 'failed');
  });

  describe('replaceSchedules', () => {
    it('upserts one scheduler per maintenance job, keyed and named by the job', async () => {
      const { jobs, queues } = build();

      await expect(jobs.replaceSchedules(JobQueue.MAINTENANCE, MAINTENANCE_SCHEDULES)).resolves.toEqual([]);

      expect(queues.maintenance.upsertJobScheduler).toHaveBeenCalledTimes(Object.values(MaintenanceJob).length);
      for (const job of Object.values(MaintenanceJob)) {
        expect(queues.maintenance.upsertJobScheduler).toHaveBeenCalledWith(job, MAINTENANCE_SCHEDULES[job], {
          name: job,
        });
      }
    });

    it('removes the schedule of a retired job, so no processor is handed ticks it does not know', async () => {
      const { jobs, queues } = build();
      queues.maintenance.getJobSchedulers.mockResolvedValue([
        { key: MaintenanceJob.SweepPayments },
        { key: 'inventory.check-low-stock' },
      ]);

      await expect(jobs.replaceSchedules(JobQueue.MAINTENANCE, MAINTENANCE_SCHEDULES)).resolves.toEqual([
        'inventory.check-low-stock',
      ]);

      expect(queues.maintenance.removeJobScheduler).toHaveBeenCalledTimes(1);
      expect(queues.maintenance.removeJobScheduler).toHaveBeenCalledWith('inventory.check-low-stock');
    });

    it('fails when Redis rejects a schedule', async () => {
      const { jobs, queues } = build();
      queues.maintenance.upsertJobScheduler.mockRejectedValue(new Error('READONLY'));

      await expect(jobs.replaceSchedules(JobQueue.MAINTENANCE, MAINTENANCE_SCHEDULES)).rejects.toThrow('READONLY');
    });
  });
});
