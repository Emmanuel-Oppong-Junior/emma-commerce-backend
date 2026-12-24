import { BackgroundJobStatus } from '../../generated/prisma/client';
import { JOB_QUEUE_DEFAULTS, JobOptions, JobQueue, KeepJobs } from '../job-queues';
import { JobState } from '../background-jobs';

/** How long a claim holds a job unless its runner renews it; then another process may run it. */
export const JOB_LEASE_MS = 60_000;
/** A running job's lease is renewed this often, well inside the lease. */
export const LEASE_RENEW_INTERVAL_MS = JOB_LEASE_MS / 3;
export const LAST_ERROR_MAX_LENGTH = 1_000;

/** A new job as stored. */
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

/**
 * A new job: `options` laid over the queue's defaults, as BullMQ merges them. Its id is the caller's, else the
 * deduplication window's, else `newId()`.
 */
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

/** Named after its fixed window of `ttl` ms, so every add in the window finds the same job. */
export function deduplicationJobId({ id, ttl }: { id: string; ttl: number }, now: Date): string {
  return `${id}:${new Date(now.getTime() - (now.getTime() % ttl)).toISOString()}`;
}

/** Named after the tick, so a tick runs once however many processes find its schedule due. */
export function scheduledJobId(schedule: string, tick: Date): string {
  return `${schedule}:${tick.toISOString()}`;
}

/** BullMQ's exponential backoff: after attempt n failed, the wait is delay × 2^(n-1); none without a backoff. */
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

/** After a failed attempt: run again after the backoff while attempts are left, else failed for good. */
export function afterFailedAttempt(job: Attempts, now: Date): AttemptOutcome {
  const attemptsMade = job.attemptsMade + 1;
  if (attemptsMade >= job.maxAttempts) return { status: BackgroundJobStatus.FAILED, attemptsMade };
  const runAt = new Date(now.getTime() + retryDelayMs(job.backoffDelayMs, attemptsMade));
  return { status: BackgroundJobStatus.WAITING, attemptsMade, runAt };
}

/**
 * After a lease ran out, because the process running the job stopped: the attempt counts, and a job with attempts
 * left runs again at once, as BullMQ runs a stalled job again.
 */
export function afterExpiredLease(job: Attempts, now: Date): AttemptOutcome {
  const attemptsMade = job.attemptsMade + 1;
  if (attemptsMade >= job.maxAttempts) return { status: BackgroundJobStatus.FAILED, attemptsMade };
  return { status: BackgroundJobStatus.WAITING, attemptsMade, runAt: now };
}

export type Retention = { remove: true } | { remove: false; expiresAt: Date | null; keepNewest: number | null };

/** A finished job is removed now, or kept until `expiresAt` (age), among the queue's newest n (count), or for good. */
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

/** The stored status in BullMQ's words: a waiting job that is not due yet is delayed. */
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
