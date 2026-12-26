import { JobQueue } from '../job-queues';
import { PHONE_OTP_JOB_OPTIONS } from '../../notifications/sms/sms-jobs';
import {
  afterExpiredLease,
  afterFailedAttempt,
  deduplicationJobId,
  JOB_LEASE_MS,
  jobState,
  leaseDeadline,
  LEASE_RENEW_INTERVAL_MS,
  newJob,
  retentionWhenFinished,
  retryDelayMs,
  scheduledJobId,
} from './job-rules';

const NOW = new Date('2026-12-24T10:00:00.000Z');
const DAY_SECONDS = 24 * 60 * 60;
const uuid = () => 'generated-id';

describe('database job rules', () => {
  describe('newJob', () => {
    it("takes the queue's defaults when the caller gives no options", () => {
      expect(newJob(JobQueue.NOTIFICATIONS, 'order.placed.v1', { orderId: 'o1' }, {}, NOW, uuid)).toEqual({
        queue: JobQueue.NOTIFICATIONS,
        id: 'generated-id',
        name: 'order.placed.v1',
        data: { orderId: 'o1' },
        maxAttempts: 6,
        backoffDelayMs: 5_000,
        removeOnComplete: { age: 7 * DAY_SECONDS },
        removeOnFail: { age: 30 * DAY_SECONDS },
        runAt: NOW,
      });
    });

    it('lays job options over the defaults, as BullMQ merges them', () => {
      const job = newJob(JobQueue.NOTIFICATIONS, 'sms.phone_otp.v1', {}, PHONE_OTP_JOB_OPTIONS, NOW, uuid);

      expect(job).toMatchObject({
        maxAttempts: 4,
        backoffDelayMs: 5_000,
        removeOnComplete: true,
        removeOnFail: { age: 60 * 60 },
      });
    });

    it("keeps the caller's job id, so adding it again is a no-op", () => {
      expect(newJob(JobQueue.WEBHOOKS, 'paystack.webhook', {}, { jobId: 'evt1' }, NOW, uuid).id).toBe('evt1');
    });

    it('runs a delayed job later', () => {
      expect(newJob(JobQueue.MAINTENANCE, 'cdn.flush-purges', {}, { delay: 6_000 }, NOW, uuid).runAt).toEqual(
        new Date('2026-12-24T10:00:06.000Z'),
      );
    });

    it('has no backoff on a queue without one: the next tick is the retry', () => {
      expect(newJob(JobQueue.MAINTENANCE, 'payments.sweep', {}, {}, NOW, uuid)).toMatchObject({
        maxAttempts: 1,
        backoffDelayMs: null,
        removeOnComplete: { count: 200 },
      });
    });

    it('names a deduplicated job after its window', () => {
      const options = { deduplication: { id: 'cdn.flush-purges', ttl: 5_000 } };
      const first = newJob(JobQueue.MAINTENANCE, 'cdn.flush-purges', {}, options, NOW, uuid);
      const sameWindow = newJob(
        JobQueue.MAINTENANCE,
        'cdn.flush-purges',
        {},
        options,
        new Date(NOW.getTime() + 4_999),
        uuid,
      );
      const nextWindow = newJob(
        JobQueue.MAINTENANCE,
        'cdn.flush-purges',
        {},
        options,
        new Date(NOW.getTime() + 5_000),
        uuid,
      );

      expect(first.id).toBe('cdn.flush-purges:2026-12-24T10:00:00.000Z');
      expect(sameWindow.id).toBe(first.id);
      expect(nextWindow.id).toBe('cdn.flush-purges:2026-12-24T10:00:05.000Z');
    });
  });

  describe('ids', () => {
    it('starts a deduplication window on a multiple of its ttl', () => {
      expect(deduplicationJobId({ id: 'flush', ttl: 5_000 }, new Date('2026-12-24T10:00:07.250Z'))).toBe(
        'flush:2026-12-24T10:00:05.000Z',
      );
    });

    it('names a schedule tick after the tick time', () => {
      expect(scheduledJobId('payments.sweep', new Date('2026-12-24T10:05:00Z'))).toBe(
        'payments.sweep:2026-12-24T10:05:00.000Z',
      );
    });
  });

  describe('retryDelayMs', () => {
    it("doubles BullMQ's exponential delay after each failed attempt", () => {
      expect([1, 2, 3, 4, 5].map((attemptsMade) => retryDelayMs(5_000, attemptsMade))).toEqual([
        5_000, 10_000, 20_000, 40_000, 80_000,
      ]);
    });

    it('retries at once without a backoff', () => {
      expect(retryDelayMs(null, 3)).toBe(0);
    });
  });

  describe('afterFailedAttempt', () => {
    it('waits out the backoff while attempts are left', () => {
      expect(afterFailedAttempt({ attemptsMade: 1, maxAttempts: 6, backoffDelayMs: 5_000 }, NOW)).toEqual({
        status: 'WAITING',
        attemptsMade: 2,
        runAt: new Date('2026-12-24T10:00:10.000Z'),
      });
    });

    it('fails for good when the last attempt fails', () => {
      expect(afterFailedAttempt({ attemptsMade: 5, maxAttempts: 6, backoffDelayMs: 5_000 }, NOW)).toEqual({
        status: 'FAILED',
        attemptsMade: 6,
      });
    });

    it('fails a single-attempt job at once', () => {
      expect(afterFailedAttempt({ attemptsMade: 0, maxAttempts: 1, backoffDelayMs: null }, NOW)).toEqual({
        status: 'FAILED',
        attemptsMade: 1,
      });
    });
  });

  describe('afterExpiredLease', () => {
    it('counts the lost attempt and runs the job again at once, without backoff', () => {
      expect(afterExpiredLease({ attemptsMade: 0, maxAttempts: 6, backoffDelayMs: 5_000 }, NOW)).toEqual({
        status: 'WAITING',
        attemptsMade: 1,
        runAt: NOW,
      });
    });

    it('fails the job when the lost attempt was its last', () => {
      expect(afterExpiredLease({ attemptsMade: 0, maxAttempts: 1, backoffDelayMs: null }, NOW)).toEqual({
        status: 'FAILED',
        attemptsMade: 1,
      });
    });
  });

  describe('retentionWhenFinished', () => {
    it('removes a job kept with true (token-bearing messages)', () => {
      expect(retentionWhenFinished(true, NOW)).toEqual({ remove: true });
    });

    it('purges a job kept by age once that age has passed', () => {
      expect(retentionWhenFinished({ age: 7 * DAY_SECONDS }, NOW)).toEqual({
        remove: false,
        expiresAt: new Date('2026-12-31T10:00:00.000Z'),
        keepNewest: null,
      });
    });

    it("keeps a job kept by count among the queue's newest", () => {
      expect(retentionWhenFinished({ count: 200 }, NOW)).toEqual({ remove: false, expiresAt: null, keepNewest: 200 });
    });

    it.each([false, null])('keeps a job for good with %j', (keep) => {
      expect(retentionWhenFinished(keep, NOW)).toEqual({ remove: false, expiresAt: null, keepNewest: null });
    });
  });

  describe('leases', () => {
    it('runs out a minute after the claim, renewed three times within it', () => {
      expect(leaseDeadline(NOW)).toEqual(new Date(NOW.getTime() + JOB_LEASE_MS));
      expect(JOB_LEASE_MS).toBe(60_000);
      expect(LEASE_RENEW_INTERVAL_MS * 3).toBe(JOB_LEASE_MS);
    });
  });

  describe('jobState', () => {
    it.each([
      ['WAITING', NOW, 'waiting'],
      ['WAITING', new Date(NOW.getTime() + 1), 'delayed'],
      ['ACTIVE', NOW, 'active'],
      ['COMPLETED', NOW, 'completed'],
      ['FAILED', NOW, 'failed'],
    ] as const)('names %s (run at %s) %s', (status, runAt, state) => {
      expect(jobState(status, runAt, NOW)).toBe(state);
    });
  });
});
