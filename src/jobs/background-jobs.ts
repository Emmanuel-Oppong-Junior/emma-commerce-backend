import { JobOptions, JobQueue } from './job-queues';

/**
 * What processors, the failed-job log and alerts, metrics and the job context read of a job. A BullMQ Job has this
 * shape; the database runner builds it from a BackgroundJob row.
 */
export interface QueueJob<T = unknown> {
  id?: string;
  name: string;
  data: T;
  queueName: string;
  /** Attempts finished: while it runs, the earlier ones; in failure handling, this one included. */
  attemptsMade: number;
  opts: { attempts?: number };
  /** When it was added, in epoch milliseconds. */
  timestamp: number;
}

/** A queue's processor as the database runner calls it: the same instance BullMQ runs through @Processor. */
export interface JobProcessor {
  process(job: QueueJob): Promise<unknown>;
  /** Called after every failed attempt, as BullMQ's `failed` event is; the last one has no attempts left. */
  onFailed(job: QueueJob | undefined, error: Error): unknown;
}

/** In BullMQ's words: waiting jobs may run now, delayed ones later (a delay or a retry's backoff). */
export type JobState = 'waiting' | 'delayed' | 'active' | 'completed' | 'failed';

/** A job as operators see it; its data is never part of it. */
export interface JobSnapshot {
  id: string;
  name: string;
  /** A JobState, or a BullMQ state the database queue does not have (prioritized, waiting-children, unknown). */
  state: string;
  attemptsMade: number;
  maxAttempts: number;
  /** The last error as thrown: it can hold addresses, so it is masked before it leaves the server. */
  failedReason: string | undefined;
  createdAt: Date;
  finishedAt: Date | null;
}

/** A repeatable job's cadence: a 5-field cron pattern, in UTC. */
export interface CronSchedule {
  pattern: string;
  tz: 'UTC';
}

/**
 * The job queue port (ADR-0019 rule 4). Producers, the failed-job admin, the queue metrics and the maintenance
 * schedules use only this. Its BullMQ adapter is the Redis behaviour; with STATE_BACKEND=database the database adapter
 * keeps the jobs in tables and the worker's DatabaseJobRunner runs them.
 */
export abstract class BackgroundJobs {
  /** Adds a job, its options laid over the queue's defaults (JOB_QUEUE_DEFAULTS); returns its id. */
  abstract add(queue: JobQueue, name: string, data: object, options?: JobOptions): Promise<string>;
  abstract find(queue: JobQueue, id: string): Promise<JobSnapshot | null>;
  /** The queue's failed jobs, most recently failed first. */
  abstract failed(queue: JobQueue, first: number): Promise<JobSnapshot[]>;
  /** Sends a failed job back to waiting with its attempts reset; false when it was no longer failed. */
  abstract retryFailed(queue: JobQueue, id: string): Promise<boolean>;
  /** Removes a failed job; false when it was no longer failed. */
  abstract removeFailed(queue: JobQueue, id: string): Promise<boolean>;
  /** How many jobs the queue holds in each of `states`. */
  abstract count(queue: JobQueue, states: readonly JobState[]): Promise<Partial<Record<JobState, number>>>;
  /** Makes the queue's repeatable jobs exactly `schedules` (job name → cadence); returns the names it removed. */
  abstract replaceSchedules(queue: JobQueue, schedules: Record<string, CronSchedule>): Promise<string[]>;
}
