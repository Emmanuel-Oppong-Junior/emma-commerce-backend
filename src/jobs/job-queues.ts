export enum JobQueue {
  NOTIFICATIONS = 'notifications',
  WEBHOOKS = 'webhooks',
  MAINTENANCE = 'maintenance',
  IMPORTS = 'imports',
}

// BullMQ's retention of a finished job: true removes it at once, age is in seconds.
export type KeepJobs = boolean | { age: number; count?: number } | { age?: number; count: number };

// The subset of BullMQ's job options both backends support, so the BullMQ adapter passes them through unchanged.
export interface JobOptions {
  jobId?: string;
  delay?: number;
  attempts?: number;
  backoff?: { type: 'exponential'; delay: number };
  removeOnComplete?: KeepJobs;
  removeOnFail?: KeepJobs;
  // BullMQ counts the ttl from the job it added; the database queue uses fixed windows, the same one job per ttl.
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
