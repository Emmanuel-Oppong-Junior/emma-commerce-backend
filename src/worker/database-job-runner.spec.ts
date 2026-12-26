import { JobQueue } from '../jobs/job-queues';
import { ClaimedJob, LEASE_EXPIRED_REASON } from '../jobs/database/database-jobs.repository';
import { LEASE_RENEW_INTERVAL_MS } from '../jobs/database/job-rules';
import {
  BUSY_POLL_INTERVAL_MS,
  DatabaseJobRunner,
  IDLE_POLL_INTERVAL_MS,
  LEASE_CHECK_INTERVAL_MS,
  pollDelayMs,
  PURGE_INTERVAL_MS,
  SCHEDULE_CHECK_INTERVAL_MS,
} from './database-job-runner';

const NOW = new Date('2026-12-24T10:00:00.000Z');

const claimed = (overrides: Partial<ClaimedJob> = {}): ClaimedJob => ({
  queue: JobQueue.NOTIFICATIONS,
  id: 'evt1',
  name: 'order.placed.v1',
  data: { eventId: 'evt1', payload: { orderId: 'o1' } },
  attemptsMade: 1,
  maxAttempts: 6,
  backoffDelayMs: 5_000,
  removeOnComplete: { age: 604_800 },
  removeOnFail: { age: 2_592_000 },
  createdAt: new Date('2026-12-24T09:59:00.000Z'),
  leaseToken: 'lease-1',
  ...overrides,
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

function build({ withRepository = true } = {}) {
  const processor = () => ({ process: jest.fn().mockResolvedValue(undefined), onFailed: jest.fn() });
  const processors = {
    [JobQueue.NOTIFICATIONS]: processor(),
    [JobQueue.WEBHOOKS]: processor(),
    [JobQueue.MAINTENANCE]: processor(),
    [JobQueue.IMPORTS]: processor(),
  };
  const repository = {
    reclaimExpired: jest.fn().mockResolvedValue({ requeued: [], failed: [] }),
    enqueueDueSchedules: jest.fn().mockResolvedValue([]),
    purgeExpired: jest.fn().mockResolvedValue(0),
    claim: jest.fn().mockResolvedValue([]),
    complete: jest.fn().mockResolvedValue(true),
    fail: jest.fn(),
    renewLeases: jest.fn().mockResolvedValue(undefined),
  };
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const runner = new DatabaseJobRunner(
    processors[JobQueue.NOTIFICATIONS] as never,
    processors[JobQueue.WEBHOOKS] as never,
    processors[JobQueue.MAINTENANCE] as never,
    processors[JobQueue.IMPORTS] as never,
    logger as never,
    withRepository ? (repository as never) : undefined,
  );
  return { runner, processors, repository, logger };
}

describe('pollDelayMs', () => {
  it('polls every second while busy, doubling while idle up to five seconds', () => {
    expect([0, 1, 2, 3, 4, 10].map((idle) => pollDelayMs(idle, BUSY_POLL_INTERVAL_MS, IDLE_POLL_INTERVAL_MS))).toEqual([
      1_000, 2_000, 4_000, 5_000, 5_000, 5_000,
    ]);
  });
});

describe('DatabaseJobRunner', () => {
  it('does nothing without the database queue (BullMQ runs the processors)', async () => {
    const { runner, processors } = build({ withRepository: false });

    runner.onApplicationBootstrap();

    await expect(runner.pollOnce(NOW)).resolves.toBe(0);
    await expect(runner.onModuleDestroy()).resolves.toBeUndefined();
    expect(processors[JobQueue.NOTIFICATIONS].process).not.toHaveBeenCalled();
  });

  it("runs a claimed job with its queue's processor and records it completed", async () => {
    const { runner, processors, repository } = build();
    const job = claimed();
    repository.claim.mockImplementation((queue: JobQueue) =>
      Promise.resolve(queue === JobQueue.NOTIFICATIONS ? [job] : []),
    );

    await expect(runner.pollOnce(NOW)).resolves.toBe(1);
    await settle();

    expect(repository.reclaimExpired).toHaveBeenCalledWith(NOW, new Set());
    expect(repository.enqueueDueSchedules).toHaveBeenCalledWith(NOW);
    for (const queue of Object.values(JobQueue)) expect(repository.claim).toHaveBeenCalledWith(queue, 1, NOW);
    expect(processors[JobQueue.NOTIFICATIONS].process).toHaveBeenCalledWith({
      id: 'evt1',
      name: 'order.placed.v1',
      data: { eventId: 'evt1', payload: { orderId: 'o1' } },
      queueName: 'notifications',
      attemptsMade: 1,
      opts: { attempts: 6 },
      timestamp: Date.parse('2026-12-24T09:59:00.000Z'),
    });
    expect(repository.complete).toHaveBeenCalledWith(job, expect.any(Date));
    expect(processors[JobQueue.WEBHOOKS].process).not.toHaveBeenCalled();
  });

  it('claims nothing more on a queue while its one job runs, and claims again once it is done', async () => {
    const { runner, processors, repository } = build();
    const running = deferred();
    processors[JobQueue.IMPORTS].process.mockReturnValueOnce(running.promise);
    repository.claim.mockImplementation((queue: JobQueue) =>
      Promise.resolve(queue === JobQueue.IMPORTS ? [claimed({ queue: JobQueue.IMPORTS })] : []),
    );

    await runner.pollOnce(NOW);
    repository.claim.mockClear();
    await runner.pollOnce(NOW);

    expect(repository.claim).not.toHaveBeenCalledWith(JobQueue.IMPORTS, expect.anything(), expect.anything());
    expect(repository.claim).toHaveBeenCalledWith(JobQueue.WEBHOOKS, 1, NOW);

    running.resolve();
    await settle();
    repository.claim.mockClear();
    await runner.pollOnce(NOW);
    expect(repository.claim).toHaveBeenCalledWith(JobQueue.IMPORTS, 1, NOW);
  });

  it("records a failed attempt and runs the processor's failure handling with the attempts made", async () => {
    const { runner, processors, repository } = build();
    const error = new Error('Email not delivered');
    processors[JobQueue.NOTIFICATIONS].process.mockRejectedValue(error);
    repository.fail.mockResolvedValue({ status: 'FAILED', attemptsMade: 6 });
    repository.claim.mockImplementation((queue: JobQueue) =>
      Promise.resolve(queue === JobQueue.NOTIFICATIONS ? [claimed({ attemptsMade: 5 })] : []),
    );

    await runner.pollOnce(NOW);
    await settle();

    expect(repository.fail).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'evt1' }),
      'Email not delivered',
      expect.any(Date),
    );
    expect(repository.complete).not.toHaveBeenCalled();
    expect(processors[JobQueue.NOTIFICATIONS].onFailed).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'evt1', queueName: 'notifications', attemptsMade: 6, opts: { attempts: 6 } }),
      error,
    );
  });

  it('drops the result of a job whose lease another process took back', async () => {
    const { runner, processors, repository, logger } = build();
    processors[JobQueue.WEBHOOKS].process.mockRejectedValueOnce(new Error('timeout'));
    repository.fail.mockResolvedValue(null);
    repository.complete.mockResolvedValue(false);
    repository.claim.mockImplementation((queue: JobQueue) =>
      Promise.resolve(
        queue === JobQueue.WEBHOOKS
          ? [claimed({ queue: JobQueue.WEBHOOKS, id: 'w1' })]
          : queue === JobQueue.IMPORTS
            ? [claimed({ queue: JobQueue.IMPORTS, id: 'i1' })]
            : [],
      ),
    );

    await runner.pollOnce(NOW);
    await settle();

    expect(processors[JobQueue.WEBHOOKS].onFailed).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('id: w1'), 'DatabaseJobRunner');
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('id: i1'), 'DatabaseJobRunner');
  });

  it('keeps running when the failure handling throws, and logs it', async () => {
    const { runner, processors, repository, logger } = build();
    processors[JobQueue.IMPORTS].process.mockRejectedValue(new Error('apply failed'));
    processors[JobQueue.IMPORTS].onFailed.mockRejectedValue(new Error('database gone'));
    repository.fail.mockResolvedValue({ status: 'FAILED', attemptsMade: 3 });
    repository.claim.mockImplementation((queue: JobQueue) =>
      Promise.resolve(queue === JobQueue.IMPORTS ? [claimed({ queue: JobQueue.IMPORTS })] : []),
    );

    await runner.pollOnce(NOW);
    await settle();

    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Failure handling of a job threw'),
      'database gone',
      'DatabaseJobRunner',
    );
  });

  it('runs the failure handling of a job that ran out of attempts when its lease was taken back', async () => {
    const { runner, processors, repository, logger } = build();
    const lost = claimed({
      queue: JobQueue.MAINTENANCE,
      id: 'payments.sweep:tick',
      name: 'payments.sweep',
      attemptsMade: 1,
      maxAttempts: 1,
    });
    repository.reclaimExpired.mockResolvedValue({ requeued: [claimed({ id: 'again' })], failed: [lost] });

    await runner.pollOnce(NOW);

    expect(processors[JobQueue.MAINTENANCE].onFailed).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'payments.sweep:tick', attemptsMade: 1, opts: { attempts: 1 } }),
      new Error(LEASE_EXPIRED_REASON),
    );
    expect(processors[JobQueue.NOTIFICATIONS].onFailed).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it('never takes back the leases of the jobs it is running', async () => {
    const { runner, processors, repository } = build();
    processors[JobQueue.NOTIFICATIONS].process.mockReturnValue(new Promise(() => undefined));
    repository.claim.mockImplementation((queue: JobQueue) =>
      Promise.resolve(queue === JobQueue.NOTIFICATIONS ? [claimed({ leaseToken: 'lease-running' })] : []),
    );

    await runner.pollOnce(NOW);
    const later = new Date(NOW.getTime() + LEASE_CHECK_INTERVAL_MS);
    await runner.pollOnce(later);

    expect(repository.reclaimExpired).toHaveBeenLastCalledWith(later, new Set(['lease-running']));
  });

  it('looks for lapsed leases and due schedule ticks only once their interval has passed, and claims every poll', async () => {
    const { runner, repository } = build();
    const at = (ms: number) => new Date(NOW.getTime() + ms);

    await runner.pollOnce(NOW);
    await runner.pollOnce(at(SCHEDULE_CHECK_INTERVAL_MS - 1));
    await runner.pollOnce(at(SCHEDULE_CHECK_INTERVAL_MS));
    await runner.pollOnce(at(LEASE_CHECK_INTERVAL_MS));

    expect(repository.reclaimExpired.mock.calls.map(([when]) => when)).toEqual([NOW, at(LEASE_CHECK_INTERVAL_MS)]);
    expect(repository.enqueueDueSchedules.mock.calls.map(([when]) => when)).toEqual([
      NOW,
      at(SCHEDULE_CHECK_INTERVAL_MS),
      at(LEASE_CHECK_INTERVAL_MS),
    ]);
    expect(repository.claim).toHaveBeenCalledTimes(4 * Object.values(JobQueue).length);
  });

  it('purges finished jobs at most once an hour', async () => {
    const { runner, repository } = build();

    await runner.pollOnce(NOW);
    await runner.pollOnce(new Date(NOW.getTime() + PURGE_INTERVAL_MS - 1));
    await runner.pollOnce(new Date(NOW.getTime() + PURGE_INTERVAL_MS));

    expect(repository.purgeExpired).toHaveBeenCalledTimes(2);
  });

  it('waits for the jobs in flight on shutdown, and claims nothing more', async () => {
    const { runner, processors, repository } = build();
    const running = deferred();
    processors[JobQueue.NOTIFICATIONS].process.mockReturnValueOnce(running.promise);
    repository.claim.mockImplementation((queue: JobQueue) =>
      Promise.resolve(queue === JobQueue.NOTIFICATIONS ? [claimed()] : []),
    );
    await runner.pollOnce(NOW);

    let stopped = false;
    const stopping = runner.onModuleDestroy().then(() => (stopped = true));
    await settle();
    expect(stopped).toBe(false);

    running.resolve();
    await stopping;
    expect(repository.complete).toHaveBeenCalled();
    repository.claim.mockClear();
    await runner.pollOnce(NOW);
    expect(repository.claim).not.toHaveBeenCalled();
  });

  describe('with its loop running', () => {
    beforeEach(() => jest.useFakeTimers({ now: NOW }));
    afterEach(() => jest.useRealTimers());

    it('renews the leases of its running jobs while they run', async () => {
      const { runner, processors, repository } = build();
      const running = deferred();
      processors[JobQueue.WEBHOOKS].process.mockReturnValueOnce(running.promise);
      repository.claim.mockImplementation((queue: JobQueue) =>
        Promise.resolve(
          queue === JobQueue.WEBHOOKS ? [claimed({ queue: JobQueue.WEBHOOKS, leaseToken: 'lease-w' })] : [],
        ),
      );

      runner.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(LEASE_RENEW_INTERVAL_MS + BUSY_POLL_INTERVAL_MS);

      expect(processors[JobQueue.WEBHOOKS].process).toHaveBeenCalledTimes(1);
      expect(repository.renewLeases).toHaveBeenCalledWith(['lease-w'], expect.any(Date));

      running.resolve();
      const stopping = runner.onModuleDestroy();
      await jest.advanceTimersByTimeAsync(IDLE_POLL_INTERVAL_MS);
      await stopping;
      expect(repository.complete).toHaveBeenCalledTimes(1);
    });

    it('logs a failed poll and keeps polling', async () => {
      const { runner, repository, logger } = build();
      repository.reclaimExpired.mockRejectedValueOnce(new Error('connection refused'));

      runner.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(LEASE_CHECK_INTERVAL_MS + IDLE_POLL_INTERVAL_MS);
      const stopping = runner.onModuleDestroy();
      await jest.advanceTimersByTimeAsync(IDLE_POLL_INTERVAL_MS);
      await stopping;

      expect(logger.error).toHaveBeenCalledWith('Database job poll failed', 'connection refused', 'DatabaseJobRunner');
      expect(repository.reclaimExpired.mock.calls.length).toBeGreaterThan(1);
    });
  });
});
