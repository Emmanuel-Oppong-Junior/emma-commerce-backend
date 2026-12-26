import { JobOptions, JobQueue } from './job-queues';

// Only what processors and the failure handling read, so a BullMQ Job and a BackgroundJob row can both provide it.
export interface QueueJob<T = unknown> {
  id?: string;
  name: string;
  data: T;
  queueName: string;
  // As in BullMQ: in failure handling this attempt is already counted.
  attemptsMade: number;
  opts: { attempts?: number };
  timestamp: number;
}

export interface JobProcessor {
  process(job: QueueJob): Promise<unknown>;
  onFailed(job: QueueJob | undefined, error: Error): unknown;
}

// BullMQ's names, so metrics and the failed-job admin read the same in both modes.
export type JobState = 'waiting' | 'delayed' | 'active' | 'completed' | 'failed';

// Never the job data: it can hold addresses and tokens.
export interface JobSnapshot {
  id: string;
  name: string;
  // BullMQ can also answer states the database queue has no counterpart for (prioritized, unknown).
  state: string;
  attemptsMade: number;
  maxAttempts: number;
  failedReason: string | undefined;
  createdAt: Date;
  finishedAt: Date | null;
}

export interface CronSchedule {
  pattern: string;
  tz: 'UTC';
}

/** The job queue port (ADR-0019 rule 4): BullMQ on Redis, or tables when STATE_BACKEND=database. */
export abstract class BackgroundJobs {
  abstract add(queue: JobQueue, name: string, data: object, options?: JobOptions): Promise<string>;
  abstract find(queue: JobQueue, id: string): Promise<JobSnapshot | null>;
  abstract failed(queue: JobQueue, first: number): Promise<JobSnapshot[]>;
  /** False when the job was no longer failed. */
  abstract retryFailed(queue: JobQueue, id: string): Promise<boolean>;
  /** False when the job was no longer failed. */
  abstract removeFailed(queue: JobQueue, id: string): Promise<boolean>;
  abstract count(queue: JobQueue, states: readonly JobState[]): Promise<Partial<Record<JobState, number>>>;
  /** Returns the names of the schedules it removed. */
  abstract replaceSchedules(queue: JobQueue, schedules: Record<string, CronSchedule>): Promise<string[]>;
}
