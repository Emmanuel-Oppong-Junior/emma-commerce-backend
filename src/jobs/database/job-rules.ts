import { BackgroundJobStatus } from '../../generated/prisma/client';
import { JOB_QUEUE_DEFAULTS, JobOptions, JobQueue, KeepJobs } from '../job-queues';
import { JobState } from '../background-jobs';

// Long enough for event-loop stalls; when it runs out unrenewed, another process takes the job back.
export const JOB_LEASE_MS = 60_000;
export const LEASE_RENEW_INTERVAL_MS = JOB_LEASE_MS / 3;
export const LAST_ERROR_MAX_LENGTH = 1_000;

export interface NewJob {
  queue: JobQueue;
  id: string;
  name: string;
  data: object;
  maxAttempts: number;
  backoffDelayMs: number | null;
  removeOnComplete: KeepJobs | null;
  removeOnFail: KeepJobs | null;
  runAt: Date;
}

// Options laid over the queue's defaults with a shallow merge, as BullMQ does.
export function newJob(
  queue: JobQueue,
  name: string,
  data: object,
  options: JobOptions,
  now: Date,
  newId: () => string,
): NewJob {
  const merged: JobOptions = { ...JOB_QUEUE_DEFAULTS[queue], ...options };
  return {
    queue,
    id: options.jobId ?? (options.deduplication ? deduplicationJobId(options.deduplication, now) : newId()),
    name,
    data,
    maxAttempts: Math.max(1, merged.attempts ?? 1),
    backoffDelayMs: merged.backoff?.delay ?? null,
    removeOnComplete: merged.removeOnComplete ?? null,
    removeOnFail: merged.removeOnFail ?? null,
    runAt: new Date(now.getTime() + (options.delay ?? 0)),
  };
}

// Every add within one fixed window finds the same job.
export function deduplicationJobId({ id, ttl }: { id: string; ttl: number }, now: Date): string {
  return `${id}:${new Date(now.getTime() - (now.getTime() % ttl)).toISOString()}`;
}

// A tick runs once however many processes find its schedule due.
export function scheduledJobId(schedule: string, tick: Date): string {
  return `${schedule}:${tick.toISOString()}`;
}

// BullMQ's exponential backoff, so a retry waits as long in both modes.
export function retryDelayMs(backoffDelayMs: number | null, attemptsMade: number): number {
  return backoffDelayMs === null ? 0 : Math.round(2 ** (attemptsMade - 1) * backoffDelayMs);
}

export interface Attempts {
  attemptsMade: number;
  maxAttempts: number;
  backoffDelayMs: number | null;
}

export type AttemptOutcome =
  | { status: typeof BackgroundJobStatus.WAITING; attemptsMade: number; runAt: Date }
  | { status: typeof BackgroundJobStatus.FAILED; attemptsMade: number };

export function afterFailedAttempt(job: Attempts, now: Date): AttemptOutcome {
  const attemptsMade = job.attemptsMade + 1;
  if (attemptsMade >= job.maxAttempts) return { status: BackgroundJobStatus.FAILED, attemptsMade };
  const runAt = new Date(now.getTime() + retryDelayMs(job.backoffDelayMs, attemptsMade));
  return { status: BackgroundJobStatus.WAITING, attemptsMade, runAt };
}

// The process running it stopped: the attempt counts, and what is left runs at once, as BullMQ reruns a stalled job.
export function afterExpiredLease(job: Attempts, now: Date): AttemptOutcome {
  const attemptsMade = job.attemptsMade + 1;
  if (attemptsMade >= job.maxAttempts) return { status: BackgroundJobStatus.FAILED, attemptsMade };
  return { status: BackgroundJobStatus.WAITING, attemptsMade, runAt: now };
}

export type Retention = { remove: true } | { remove: false; expiresAt: Date | null; keepNewest: number | null };

export function retentionWhenFinished(keep: KeepJobs | null, finishedAt: Date): Retention {
  if (keep === true) return { remove: true };
  if (keep === false || keep === null) return { remove: false, expiresAt: null, keepNewest: null };
  return {
    remove: false,
    expiresAt: keep.age === undefined ? null : new Date(finishedAt.getTime() + keep.age * 1000),
    keepNewest: keep.count ?? null,
  };
}

export function leaseDeadline(now: Date): Date {
  return new Date(now.getTime() + JOB_LEASE_MS);
}

export function jobState(status: BackgroundJobStatus, runAt: Date, now: Date): JobState {
  switch (status) {
    case BackgroundJobStatus.WAITING:
      return runAt > now ? 'delayed' : 'waiting';
    case BackgroundJobStatus.ACTIVE:
      return 'active';
    case BackgroundJobStatus.COMPLETED:
      return 'completed';
    case BackgroundJobStatus.FAILED:
      return 'failed';
  }
}
