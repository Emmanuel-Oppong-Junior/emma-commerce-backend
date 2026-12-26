import { ConflictException, NotFoundException } from '@nestjs/common';
import { FailedJobsService, sanitizeFailedReason } from './failed-jobs.service';
import { JobQueue } from './job-queues';
import { JobSnapshot } from './background-jobs';

const failedJob = (overrides: Partial<JobSnapshot> = {}): JobSnapshot => ({
  id: 'evt1',
  name: 'order.placed.v1',
  state: 'failed',
  attemptsMade: 6,
  maxAttempts: 6,
  failedReason: 'Email not delivered: Order Confirmed | rate_limit_exceeded for kwame.asante@gmail.com',
  createdAt: new Date(Date.UTC(2026, 10, 20, 8, 0, 0)),
  finishedAt: new Date(Date.UTC(2026, 10, 20, 8, 5, 0)),
  ...overrides,
});

function buildService() {
  const jobs = {
    failed: jest.fn(),
    find: jest.fn(),
    retryFailed: jest.fn().mockResolvedValue(true),
    removeFailed: jest.fn().mockResolvedValue(true),
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const service = new FailedJobsService(audit as never, jobs as never);
  return { service, jobs, audit };
}

describe('sanitizeFailedReason', () => {
  it('masks email addresses and caps the length', () => {
    const reason = sanitizeFailedReason(`to ama@example.com.gh and <kofi@shop.test>: ${'x'.repeat(600)}`);

    expect(reason).not.toContain('ama@');
    expect(reason).not.toContain('kofi@');
    expect(reason.startsWith('to [email] and <[email]>: ')).toBe(true);
    expect(reason).toHaveLength(500);
  });

  it('returns an empty string for a job with no reason', () => {
    expect(sanitizeFailedReason(undefined)).toBe('');
  });
});

describe('FailedJobsService', () => {
  describe('list', () => {
    it("returns the queue's newest failed jobs without their data, with addresses masked, and audits the view", async () => {
      const { service, jobs, audit } = buildService();
      jobs.failed.mockResolvedValue([failedJob()]);

      const listed = await service.list(JobQueue.NOTIFICATIONS, 20, 'super1');

      expect(jobs.failed).toHaveBeenCalledWith(JobQueue.NOTIFICATIONS, 20);
      expect(listed).toEqual([
        {
          queue: JobQueue.NOTIFICATIONS,
          id: 'evt1',
          name: 'order.placed.v1',
          attemptsMade: 6,
          maxAttempts: 6,
          failedReason: 'Email not delivered: Order Confirmed | rate_limit_exceeded for [email]',
          createdAt: new Date('2026-11-20T08:00:00.000Z'),
          failedAt: new Date('2026-11-20T08:05:00.000Z'),
        },
      ]);
      expect(audit.log).toHaveBeenCalledWith({
        entity: 'FailedJob',
        entityId: 'notifications',
        action: 'VIEW',
        userId: 'super1',
        details: { count: 1 },
      });
    });

    it('reads only the requested queue', async () => {
      const { service, jobs } = buildService();
      jobs.failed.mockResolvedValue([]);

      await service.list(JobQueue.WEBHOOKS, 5, 'super1');

      expect(jobs.failed).toHaveBeenCalledTimes(1);
      expect(jobs.failed).toHaveBeenCalledWith(JobQueue.WEBHOOKS, 5);
    });
  });

  describe('retry', () => {
    it('sends a failed job back with its attempts reset and audits the retry', async () => {
      const { service, jobs, audit } = buildService();
      jobs.find.mockResolvedValue(failedJob());

      const result = await service.retry(JobQueue.NOTIFICATIONS, 'evt1', 'super1');

      expect(jobs.find).toHaveBeenCalledWith(JobQueue.NOTIFICATIONS, 'evt1');
      expect(jobs.retryFailed).toHaveBeenCalledWith(JobQueue.NOTIFICATIONS, 'evt1');
      expect(result).toMatchObject({ id: 'evt1', attemptsMade: 6 });
      expect(audit.log).toHaveBeenCalledWith({
        entity: 'FailedJob',
        entityId: 'notifications:evt1',
        action: 'RETRY',
        userId: 'super1',
        details: { name: 'order.placed.v1', attemptsMade: 6 },
      });
    });

    it('rejects an unknown job with NOT_FOUND and audits nothing', async () => {
      const { service, jobs, audit } = buildService();
      jobs.find.mockResolvedValue(null);

      await expect(service.retry(JobQueue.WEBHOOKS, 'missing', 'super1')).rejects.toThrow(NotFoundException);
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('refuses to retry a job that is not in the failed set', async () => {
      const { service, jobs, audit } = buildService();
      jobs.find.mockResolvedValue(failedJob({ state: 'completed' }));

      await expect(service.retry(JobQueue.MAINTENANCE, 'evt1', 'super1')).rejects.toThrow(
        new ConflictException('Job "evt1" is completed; only failed jobs can be retried'),
      );
      expect(jobs.retryFailed).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('refuses a job another request moved out of the failed set after the check', async () => {
      const { service, jobs, audit } = buildService();
      jobs.find.mockResolvedValue(failedJob());
      jobs.retryFailed.mockResolvedValue(false);

      await expect(service.retry(JobQueue.WEBHOOKS, 'evt1', 'super1')).rejects.toThrow(
        new ConflictException('Job "evt1" is no longer failed; only failed jobs can be retried'),
      );
      expect(audit.log).not.toHaveBeenCalled();
    });
  });

  describe('dismiss (UAT-124)', () => {
    it('removes a failed job from the failed set and audits what it was, without its data', async () => {
      const { service, jobs, audit } = buildService();
      jobs.find.mockResolvedValue(failedJob());

      const dismissed = await service.dismiss(JobQueue.MAINTENANCE, 'evt1', 'super1');

      expect(jobs.removeFailed).toHaveBeenCalledWith(JobQueue.MAINTENANCE, 'evt1');
      expect(dismissed).toMatchObject({ id: 'evt1', name: 'order.placed.v1', attemptsMade: 6 });
      expect(audit.log).toHaveBeenCalledWith({
        entity: 'FailedJob',
        entityId: 'maintenance:evt1',
        action: 'DISMISS',
        userId: 'super1',
        details: { name: 'order.placed.v1', attemptsMade: 6, failedReason: expect.stringContaining('[email]') },
      });
      expect(JSON.stringify(audit.log.mock.calls)).not.toMatch(/kwame/);
    });

    it('refuses a job that is not failed (CONFLICT) or unknown (NOT_FOUND) and removes nothing', async () => {
      const { service, jobs, audit } = buildService();
      jobs.find.mockResolvedValueOnce(failedJob({ state: 'waiting' })).mockResolvedValueOnce(null);

      await expect(service.dismiss(JobQueue.MAINTENANCE, 'evt1', 'super1')).rejects.toThrow(ConflictException);
      await expect(service.dismiss(JobQueue.MAINTENANCE, 'nope', 'super1')).rejects.toThrow(NotFoundException);
      expect(jobs.removeFailed).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('refuses a job another request moved out of the failed set after the check', async () => {
      const { service, jobs, audit } = buildService();
      jobs.find.mockResolvedValue(failedJob());
      jobs.removeFailed.mockResolvedValue(false);

      await expect(service.dismiss(JobQueue.MAINTENANCE, 'evt1', 'super1')).rejects.toThrow(
        new ConflictException('Job "evt1" is no longer failed; only failed jobs can be dismissed'),
      );
      expect(audit.log).not.toHaveBeenCalled();
    });
  });
});
