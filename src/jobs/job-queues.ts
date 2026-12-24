export enum JobQueue {
  NOTIFICATIONS = 'notifications',
  WEBHOOKS = 'webhooks',
  MAINTENANCE = 'maintenance',
  IMPORTS = 'imports',
}

/** How long a finished job is kept, as BullMQ reads it: true removes it at once; age (seconds) and count keep some. */
export type KeepJobs = boolean | { age: number; count?: number } | { age?: number; count: number };

/** Options of one job, laid over its queue's defaults; the subset of BullMQ's options both job backends support. */
export interface JobOptions {
  /** Makes adding idempotent: an id the queue still holds (kept after it finished, see removeOnComplete) is a no-op. */
  jobId?: string;
  /** Milliseconds before it may run. */
  delay?: number;
  attempts?: number;
  /** Retry n waits delay × 2^(n-1) ms; without it a failed attempt is retried at once. */
  backoff?: { type: 'exponential'; delay: number };
  removeOnComplete?: KeepJobs;
  removeOnFail?: KeepJobs;
  /**
   * At most one job per id and ttl milliseconds; later adds are no-ops. BullMQ counts the ttl from the job it added,
   * the database queue in fixed windows.
   */
  deduplication?: { id: string; ttl: number };
}

export type QueueJobDefaults = Pick<JobOptions, 'attempts' | 'backoff' | 'removeOnComplete' | 'removeOnFail'>;

const DAY_SECONDS = 24 * 60 * 60;

// Completed jobs are kept for a week so a re-add with the same jobId (outbox event id, webhook id) stays a no-op;
// failed jobs are kept for a month so they can be listed and retried.
export const JOB_QUEUE_DEFAULTS: Record<JobQueue, QueueJobDefaults> = {
  [JobQueue.NOTIFICATIONS]: {
    attempts: 6,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { age: 7 * DAY_SECONDS },
    removeOnFail: { age: 30 * DAY_SECONDS },
  },
  [JobQueue.WEBHOOKS]: {
    attempts: 8,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { age: 7 * DAY_SECONDS },
    removeOnFail: { age: 30 * DAY_SECONDS },
  },
  // Repeatable jobs: the next tick is the retry.
  [JobQueue.MAINTENANCE]: {
    attempts: 1,
    removeOnComplete: { count: 200 },
    removeOnFail: { age: 30 * DAY_SECONDS },
  },
  // Bulk import validation and apply runs (P8-I); applied rows are tracked per row, so a retry skips them.
  [JobQueue.IMPORTS]: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 10_000 },
    removeOnComplete: { age: 7 * DAY_SECONDS },
    removeOnFail: { age: 30 * DAY_SECONDS },
  },
};

export function isJobQueue(value: string): value is JobQueue {
  return (Object.values(JobQueue) as string[]).includes(value);
}
