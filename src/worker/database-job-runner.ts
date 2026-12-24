import { Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy, Optional } from '@nestjs/common';
import { LoggerService } from '../commons/logger.service';
import { describeErrorForLog } from '../commons/filters/error-classification';
import { JobQueue } from '../jobs/job-queues';
import { JobProcessor, QueueJob } from '../jobs/background-jobs';
import { ClaimedJob, DatabaseJobsRepository, LEASE_EXPIRED_REASON } from '../jobs/database/database-jobs.repository';
import { AttemptOutcome, LEASE_RENEW_INTERVAL_MS } from '../jobs/database/job-rules';
import { NotificationsProcessor } from '../notifications/notifications.processor';
import { PaymentWebhookProcessor } from '../payment/payment-webhook.processor';
import { ImportsProcessor } from '../imports/imports.processor';
import { MaintenanceProcessor } from './maintenance.processor';

/** Jobs run at once per queue in each process: one, like a BullMQ worker with its default concurrency. */
export const DATABASE_QUEUE_CONCURRENCY: Record<JobQueue, number> = {
  [JobQueue.NOTIFICATIONS]: 1,
  [JobQueue.WEBHOOKS]: 1,
  [JobQueue.MAINTENANCE]: 1,
  [JobQueue.IMPORTS]: 1,
};
/** Polls this often while it finds or runs jobs; each idle poll doubles the wait, up to IDLE_POLL_INTERVAL_MS. */
export const BUSY_POLL_INTERVAL_MS = 1_000;
export const IDLE_POLL_INTERVAL_MS = 5_000;
/**
 * How often each process does the upkeep around the claims, at most: due schedule ticks are whole minutes, a lapsed
 * lease has already waited a minute, and finished jobs are kept for days. A busy queue then costs only its claims.
 */
export const SCHEDULE_CHECK_INTERVAL_MS = 1_000;
export const LEASE_CHECK_INTERVAL_MS = 5_000;
export const PURGE_INTERVAL_MS = 60 * 60 * 1000;
const CONTEXT = 'DatabaseJobRunner';

/** The wait before the next poll after `idlePolls` polls in a row found nothing to do. */
export function pollDelayMs(idlePolls: number, busyMs: number, idleMs: number): number {
  return Math.min(idleMs, busyMs * 2 ** idlePolls);
}

interface RunningJob {
  queue: JobQueue;
  leaseToken: string;
  done: Promise<void>;
}

function toQueueJob(job: ClaimedJob): QueueJob {
  return {
    id: job.id,
    name: job.name,
    data: job.data,
    queueName: job.queue,
    attemptsMade: job.attemptsMade,
    opts: { attempts: job.maxAttempts },
    timestamp: job.createdAt.getTime(),
  };
}

const jobLabel = (job: { queue?: string; queueName?: string; name: string; id?: string }) =>
  `queue: ${job.queue ?? job.queueName} | name: ${job.name} | id: ${job.id}`;

/**
 * Worker-only, with STATE_BACKEND=database (ADR-0019 rule 4): claims due jobs from the database and runs them with the
 * processor instances BullMQ runs through @Processor, one per queue. It renews the leases of the jobs it runs, takes
 * back jobs whose lease ran out, adds the jobs of due schedule ticks and purges finished jobs past their retention.
 * The repository is provided only in that mode; with BullMQ the runner does nothing.
 */
@Injectable()
export class DatabaseJobRunner implements OnApplicationBootstrap, OnModuleDestroy {
  busyPollMs = BUSY_POLL_INTERVAL_MS;
  idlePollMs = IDLE_POLL_INTERVAL_MS;
  private readonly processors: Record<JobQueue, JobProcessor>;
  private readonly running = new Map<string, RunningJob>();
  private loop: Promise<void> | null = null;
  private renewal: NodeJS.Timeout | null = null;
  private renewing = false;
  private stopping = false;
  private wake: (() => void) | null = null;
  private readonly nextUpkeepAt = { leases: 0, schedules: 0, purge: 0 };

  constructor(
    notifications: NotificationsProcessor,
    webhooks: PaymentWebhookProcessor,
    maintenance: MaintenanceProcessor,
    imports: ImportsProcessor,
    private readonly logger: LoggerService,
    @Optional() @Inject(DatabaseJobsRepository) private readonly repository?: DatabaseJobsRepository,
  ) {
    this.processors = {
      [JobQueue.NOTIFICATIONS]: notifications,
      [JobQueue.WEBHOOKS]: webhooks,
      [JobQueue.MAINTENANCE]: maintenance,
      [JobQueue.IMPORTS]: imports,
    };
  }

  onApplicationBootstrap(): void {
    if (!this.repository) return;
    this.renewal = setInterval(() => void this.renewLeases(), LEASE_RENEW_INTERVAL_MS);
    this.renewal.unref();
    this.loop = this.pollUntilStopped();
    this.logger.log(
      `Running background jobs from the database | queues: ${Object.values(JobQueue).join(', ')}`,
      CONTEXT,
    );
  }

  /** Graceful shutdown: claims nothing more and waits for the jobs in flight, still renewing their leases. */
  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    this.wake?.();
    await this.loop;
    await Promise.all([...this.running.values()].map(({ done }) => done));
    if (this.renewal) clearInterval(this.renewal);
  }

  /**
   * One pass: takes back lapsed leases, adds the jobs of due schedule ticks and purges old jobs (each when its interval
   * has passed), then claims as many due jobs per queue as there is room for and starts them. The loop calls it; it
   * returns how many it started.
   */
  async pollOnce(now = new Date()): Promise<number> {
    const repository = this.repository;
    if (!repository) return 0;
    if (this.upkeepDue('leases', LEASE_CHECK_INTERVAL_MS, now)) await this.reclaimExpiredLeases(repository, now);
    if (this.upkeepDue('schedules', SCHEDULE_CHECK_INTERVAL_MS, now)) await repository.enqueueDueSchedules(now);
    if (this.upkeepDue('purge', PURGE_INTERVAL_MS, now)) await repository.purgeExpired(now);
    let started = 0;
    for (const queue of Object.values(JobQueue)) {
      const room = DATABASE_QUEUE_CONCURRENCY[queue] - this.runningIn(queue);
      if (this.stopping || room <= 0) continue;
      for (const job of await repository.claim(queue, room, now)) {
        this.start(repository, job);
        started += 1;
      }
    }
    return started;
  }

  private async pollUntilStopped(): Promise<void> {
    let idlePolls = 0;
    while (!this.stopping) {
      let started = 0;
      try {
        started = await this.pollOnce();
      } catch (error) {
        this.logger.error('Database job poll failed', describeErrorForLog(error), CONTEXT);
      }
      idlePolls = started > 0 || this.running.size > 0 ? 0 : idlePolls + 1;
      await this.sleep(pollDelayMs(idlePolls, this.busyPollMs, this.idlePollMs));
    }
  }

  /** Waits `ms`, or less when a job finishes (its queue has room again) or shutdown starts. */
  private sleep(ms: number): Promise<void> {
    if (this.stopping) return Promise.resolve();
    return new Promise((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        this.wake = null;
        resolve();
      };
      const timer = setTimeout(wake, ms);
      this.wake = wake;
    });
  }

  private upkeepDue(task: keyof DatabaseJobRunner['nextUpkeepAt'], intervalMs: number, now: Date): boolean {
    if (now.getTime() < this.nextUpkeepAt[task]) return false;
    this.nextUpkeepAt[task] = now.getTime() + intervalMs;
    return true;
  }

  private runningIn(queue: JobQueue): number {
    let count = 0;
    for (const job of this.running.values()) if (job.queue === queue) count += 1;
    return count;
  }

  private start(repository: DatabaseJobsRepository, job: ClaimedJob): void {
    const key = `${job.queue}:${job.id}`;
    const done = this.run(repository, job).finally(() => {
      this.running.delete(key);
      this.wake?.();
    });
    this.running.set(key, { queue: job.queue, leaseToken: job.leaseToken, done });
  }

  private async run(repository: DatabaseJobsRepository, job: ClaimedJob): Promise<void> {
    const processor = this.processors[job.queue];
    try {
      await processor.process(toQueueJob(job));
    } catch (error) {
      await this.recordFailure(repository, processor, job, error instanceof Error ? error : new Error(String(error)));
      return;
    }
    try {
      if (!(await repository.complete(job, new Date()))) this.warnLeaseLost(job, 'completed');
    } catch (error) {
      this.logger.error(
        `Job completed but not recorded; it runs again once its lease runs out | ${jobLabel(job)}`,
        describeErrorForLog(error),
        CONTEXT,
      );
    }
  }

  private async recordFailure(
    repository: DatabaseJobsRepository,
    processor: JobProcessor,
    job: ClaimedJob,
    error: Error,
  ): Promise<void> {
    let outcome: AttemptOutcome | null;
    try {
      outcome = await repository.fail(job, error.message, new Date());
    } catch (recordError) {
      this.logger.error(
        `Job failed and the failure was not recorded; it runs again once its lease runs out | ${jobLabel(job)}`,
        describeErrorForLog(recordError),
        CONTEXT,
      );
      return;
    }
    if (!outcome) return this.warnLeaseLost(job, 'failed');
    await this.handleFailure(processor, { ...toQueueJob(job), attemptsMade: outcome.attemptsMade }, error);
  }

  /** The processor's handling of BullMQ's `failed` event, after every failed attempt: log, Sentry, staff alerts. */
  private async handleFailure(processor: JobProcessor, job: QueueJob, error: Error): Promise<void> {
    try {
      await processor.onFailed(job, error);
    } catch (handlerError) {
      this.logger.error(
        `Failure handling of a job threw | ${jobLabel(job)}`,
        describeErrorForLog(handlerError),
        CONTEXT,
      );
    }
  }

  private async reclaimExpiredLeases(repository: DatabaseJobsRepository, now: Date): Promise<void> {
    const own = new Set([...this.running.values()].map(({ leaseToken }) => leaseToken));
    const { requeued, failed } = await repository.reclaimExpired(now, own);
    for (const job of [...requeued, ...failed]) {
      this.logger.warn(
        `Took back a job whose lease ran out | ${jobLabel(job)} | attempt: ${job.attemptsMade}/${job.maxAttempts}`,
        CONTEXT,
      );
    }
    for (const job of failed) {
      await this.handleFailure(this.processors[job.queue], toQueueJob(job), new Error(LEASE_EXPIRED_REASON));
    }
  }

  private async renewLeases(): Promise<void> {
    const leaseTokens = [...new Set([...this.running.values()].map(({ leaseToken }) => leaseToken))];
    if (!this.repository || this.renewing || leaseTokens.length === 0) return;
    this.renewing = true;
    try {
      await this.repository.renewLeases(leaseTokens, new Date());
    } catch (error) {
      this.logger.warn(`Job leases not renewed | ${describeErrorForLog(error)}`, CONTEXT);
    } finally {
      this.renewing = false;
    }
  }

  private warnLeaseLost(job: ClaimedJob, outcome: string): void {
    this.logger.warn(
      `Job ${outcome} after its lease ran out and another run took it; this result is dropped | ${jobLabel(job)}`,
      CONTEXT,
    );
  }
}
