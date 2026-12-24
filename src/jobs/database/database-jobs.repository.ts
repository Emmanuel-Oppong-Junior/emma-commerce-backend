import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { BackgroundJobStatus, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { isJobQueue, JobQueue, KeepJobs } from '../job-queues';
import { nextCronTime, parseCron } from './cron';
import {
  afterExpiredLease,
  afterFailedAttempt,
  AttemptOutcome,
  LAST_ERROR_MAX_LENGTH,
  leaseDeadline,
  NewJob,
  newJob,
  retentionWhenFinished,
  scheduledJobId,
} from './job-rules';

const { WAITING, ACTIVE, COMPLETED, FAILED } = BackgroundJobStatus;
type Db = Prisma.TransactionClient | PrismaService;

// Per poll: enough to catch up after a pause without one transaction holding many locks.
const RECLAIM_BATCH = 50;
const SCHEDULE_BATCH = 50;
export const LEASE_EXPIRED_REASON = 'Lease expired: the process running the job stopped before it finished';

/** A job as operators see it: everything but its data. */
const SNAPSHOT_FIELDS = {
  id: true,
  name: true,
  status: true,
  runAt: true,
  attemptsMade: true,
  maxAttempts: true,
  lastError: true,
  createdAt: true,
  finishedAt: true,
} satisfies Prisma.BackgroundJobSelect;

export type JobSnapshotRow = Prisma.BackgroundJobGetPayload<{ select: typeof SNAPSHOT_FIELDS }>;

const CLAIMED_FIELDS = {
  queue: true,
  id: true,
  name: true,
  data: true,
  attemptsMade: true,
  maxAttempts: true,
  backoffDelayMs: true,
  removeOnComplete: true,
  removeOnFail: true,
  createdAt: true,
  leaseToken: true,
} satisfies Prisma.BackgroundJobSelect;

/** A job a runner holds: its row as claimed, under the claim's lease token. */
export interface ClaimedJob {
  queue: JobQueue;
  id: string;
  name: string;
  data: Prisma.JsonValue;
  attemptsMade: number;
  maxAttempts: number;
  backoffDelayMs: number | null;
  removeOnComplete: Prisma.JsonValue;
  removeOnFail: Prisma.JsonValue;
  createdAt: Date;
  leaseToken: string;
}

export interface ReclaimedJobs {
  /** Back to waiting, to run again at once. */
  requeued: ClaimedJob[];
  /** Out of attempts: failed for good, `attemptsMade` counting the lost one. */
  failed: ClaimedJob[];
}

interface DueSchedule {
  name: string;
  queue: string;
  pattern: string;
  nextRunAt: Date;
}

function createInput(job: NewJob): Prisma.BackgroundJobCreateManyInput {
  return {
    ...job,
    data: job.data as Prisma.InputJsonObject,
    removeOnComplete: job.removeOnComplete ?? Prisma.DbNull,
    removeOnFail: job.removeOnFail ?? Prisma.DbNull,
  };
}

function toClaimedJob(row: Prisma.BackgroundJobGetPayload<{ select: typeof CLAIMED_FIELDS }>): ClaimedJob {
  if (!isJobQueue(row.queue) || row.leaseToken === null) {
    throw new Error(`Job ${row.queue}:${row.id} is not a claimed job of a known queue`);
  }
  return { ...row, queue: row.queue, leaseToken: row.leaseToken };
}

/**
 * Every read and write of the database job queue (STATE_BACKEND=database): BackgroundJob and JobSchedule. Claims use
 * FOR UPDATE SKIP LOCKED, which PostgreSQL, MySQL 8 and MariaDB 10.6 share; statuses are inline literals and times
 * parameters, so the SQL needs no PostgreSQL casts.
 */
@Injectable()
export class DatabaseJobsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Stores the job unless the queue already holds its id: adding again is a no-op. */
  async insert(job: NewJob): Promise<void> {
    await this.prisma.backgroundJob.createMany({ data: [createInput(job)], skipDuplicates: true });
  }

  find(queue: JobQueue, id: string): Promise<JobSnapshotRow | null> {
    return this.prisma.backgroundJob.findUnique({ where: { queue_id: { queue, id } }, select: SNAPSHOT_FIELDS });
  }

  findFailed(queue: JobQueue, first: number): Promise<JobSnapshotRow[]> {
    return this.prisma.backgroundJob.findMany({
      where: { queue, status: FAILED },
      orderBy: [{ finishedAt: 'desc' }, { id: 'asc' }],
      take: first,
      select: SNAPSHOT_FIELDS,
    });
  }

  /** Moves a failed job back to waiting, due now, with its attempts and error cleared; false if it was not failed. */
  async retryFailed(queue: JobQueue, id: string, now: Date): Promise<boolean> {
    const { count } = await this.prisma.backgroundJob.updateMany({
      where: { queue, id, status: FAILED },
      data: { status: WAITING, attemptsMade: 0, runAt: now, lastError: null, finishedAt: null, expiresAt: null },
    });
    return count === 1;
  }

  async removeFailed(queue: JobQueue, id: string): Promise<boolean> {
    const { count } = await this.prisma.backgroundJob.deleteMany({ where: { queue, id, status: FAILED } });
    return count === 1;
  }

  /** Jobs per stored status, and how many of the waiting ones are not due yet. */
  async countByStatus(
    queue: JobQueue,
    now: Date,
  ): Promise<{ byStatus: Partial<Record<BackgroundJobStatus, number>>; notDue: number }> {
    const [groups, notDue] = await Promise.all([
      this.prisma.backgroundJob.groupBy({ by: ['status'], where: { queue }, _count: { _all: true } }),
      this.prisma.backgroundJob.count({ where: { queue, status: WAITING, runAt: { gt: now } } }),
    ]);
    return { byStatus: Object.fromEntries(groups.map((group) => [group.status, group._count._all])), notDue };
  }

  /**
   * Makes the queue's schedules exactly `patterns` (job name → cron pattern): adds the missing ones with their next
   * tick after `now`, restarts one whose pattern changed from `now`, and deletes the others. An unchanged schedule
   * keeps its next tick, so a restart skips none. Safe to run from several workers at once.
   * @returns the names deleted.
   */
  async replaceSchedules(queue: JobQueue, patterns: Record<string, string>, now: Date): Promise<string[]> {
    const schedules = Object.entries(patterns).map(([name, pattern]) => ({
      name,
      queue,
      pattern,
      nextRunAt: nextCronTime(parseCron(pattern), now),
    }));
    await this.prisma.jobSchedule.createMany({ data: schedules, skipDuplicates: true });
    for (const schedule of schedules) {
      await this.prisma.jobSchedule.updateMany({
        where: { name: schedule.name, OR: [{ pattern: { not: schedule.pattern } }, { queue: { not: queue } }] },
        data: { pattern: schedule.pattern, queue, nextRunAt: schedule.nextRunAt },
      });
    }
    const retired = await this.prisma.jobSchedule.findMany({
      where: { queue, name: { notIn: schedules.map(({ name }) => name) } },
      select: { name: true },
    });
    const names = retired.map(({ name }) => name);
    if (names.length > 0) await this.prisma.jobSchedule.deleteMany({ where: { queue, name: { in: names } } });
    return names;
  }

  /**
   * Claims up to `limit` of the queue's due jobs, oldest due first, under one new lease: locked rows (another process
   * claiming them) are skipped, not waited for.
   */
  claim(queue: JobQueue, limit: number, now: Date): Promise<ClaimedJob[]> {
    return this.prisma.$transaction(async (tx) => {
      const due = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "BackgroundJob"
        WHERE "queue" = ${queue} AND "status" = 'WAITING' AND "runAt" <= ${now}
        ORDER BY "runAt", "createdAt"
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED`;
      if (due.length === 0) return [];
      const leaseToken = randomUUID();
      await tx.backgroundJob.updateMany({
        where: { queue, id: { in: due.map(({ id }) => id) }, status: WAITING },
        data: { status: ACTIVE, leaseToken, leaseUntil: leaseDeadline(now) },
      });
      const claimed = await tx.backgroundJob.findMany({ where: { queue, leaseToken }, select: CLAIMED_FIELDS });
      return claimed.map(toClaimedJob);
    });
  }

  /** Extends the leases of the claims a runner still holds. */
  async renewLeases(leaseTokens: string[], now: Date): Promise<void> {
    await this.prisma.backgroundJob.updateMany({
      where: { status: ACTIVE, leaseToken: { in: leaseTokens } },
      data: { leaseUntil: leaseDeadline(now) },
    });
  }

  /** Records a successful run, kept as its retention says; false when the claim had lost the job (lease ran out). */
  async complete(job: ClaimedJob, now: Date): Promise<boolean> {
    const held = heldBy(job);
    const retention = retentionWhenFinished(job.removeOnComplete as KeepJobs | null, now);
    if (retention.remove) return (await this.prisma.backgroundJob.deleteMany({ where: held })).count === 1;
    const { count } = await this.prisma.backgroundJob.updateMany({
      where: held,
      data: {
        status: COMPLETED,
        attemptsMade: job.attemptsMade + 1,
        finishedAt: now,
        expiresAt: retention.expiresAt,
        leaseToken: null,
        leaseUntil: null,
      },
    });
    if (count === 1 && retention.keepNewest !== null) {
      await this.keepNewest(this.prisma, job.queue, COMPLETED, retention.keepNewest);
    }
    return count === 1;
  }

  /**
   * Records a failed run: back to waiting after the backoff, or failed for good once out of attempts.
   * @returns the outcome, or null when the claim had lost the job (lease ran out).
   */
  async fail(job: ClaimedJob, error: string, now: Date): Promise<AttemptOutcome | null> {
    const outcome = afterFailedAttempt(job, now);
    return (await this.recordOutcome(this.prisma, job, outcome, error, now)) ? outcome : null;
  }

  /**
   * Takes back running jobs whose lease ran out, except the claims in `ownLeaseTokens` (this process still runs them
   * and renews their leases). The lost attempt counts: a job with attempts left waits to run again at once, the
   * others fail for good.
   */
  reclaimExpired(now: Date, ownLeaseTokens: ReadonlySet<string>): Promise<ReclaimedJobs> {
    return this.prisma.$transaction(async (tx) => {
      const expired = await tx.$queryRaw<{ queue: string; id: string; leaseToken: string }[]>`
        SELECT "queue", "id", "leaseToken" FROM "BackgroundJob"
        WHERE "status" = 'ACTIVE' AND "leaseUntil" < ${now}
        ORDER BY "leaseUntil"
        LIMIT ${RECLAIM_BATCH}
        FOR UPDATE SKIP LOCKED`;
      const reclaimed: ReclaimedJobs = { requeued: [], failed: [] };
      const others = expired.filter(({ leaseToken }) => !ownLeaseTokens.has(leaseToken));
      if (others.length === 0) return reclaimed;
      const rows = await tx.backgroundJob.findMany({
        where: { OR: others.map(({ queue, id }) => ({ queue, id })) },
        select: CLAIMED_FIELDS,
      });
      for (const job of rows.map(toClaimedJob)) {
        const outcome = afterExpiredLease(job, now);
        if (!(await this.recordOutcome(tx, job, outcome, LEASE_EXPIRED_REASON, now))) continue;
        if (outcome.status === FAILED) reclaimed.failed.push({ ...job, attemptsMade: outcome.attemptsMade });
        else reclaimed.requeued.push({ ...job, attemptsMade: outcome.attemptsMade });
      }
      return reclaimed;
    });
  }

  /**
   * Adds one job per due schedule tick and moves each schedule to its next tick after `now`, in one transaction: a
   * tick missed while no worker ran fires once, late. The job id names the tick, so it runs once across processes.
   * @returns the ids of the jobs added.
   */
  enqueueDueSchedules(now: Date): Promise<string[]> {
    return this.prisma.$transaction(async (tx) => {
      const due = await tx.$queryRaw<DueSchedule[]>`
        SELECT "name", "queue", "pattern", "nextRunAt" FROM "JobSchedule"
        WHERE "nextRunAt" <= ${now}
        ORDER BY "nextRunAt"
        LIMIT ${SCHEDULE_BATCH}
        FOR UPDATE SKIP LOCKED`;
      const added: string[] = [];
      for (const schedule of due) {
        if (!isJobQueue(schedule.queue))
          throw new Error(`Schedule ${schedule.name} names unknown queue ${schedule.queue}`);
        const advanced = await tx.jobSchedule.updateMany({
          where: { name: schedule.name, nextRunAt: schedule.nextRunAt },
          data: { nextRunAt: nextCronTime(parseCron(schedule.pattern), now), lastRunAt: schedule.nextRunAt },
        });
        if (advanced.count === 0) continue;
        const jobId = scheduledJobId(schedule.name, schedule.nextRunAt);
        const job = newJob(schedule.queue, schedule.name, {}, { jobId }, now, randomUUID);
        await tx.backgroundJob.createMany({ data: [createInput(job)], skipDuplicates: true });
        added.push(jobId);
      }
      return added;
    });
  }

  /** Deletes finished jobs whose retention has run out. */
  async purgeExpired(now: Date): Promise<number> {
    return (await this.prisma.backgroundJob.deleteMany({ where: { expiresAt: { lt: now } } })).count;
  }

  private async recordOutcome(
    db: Db,
    job: ClaimedJob,
    outcome: AttemptOutcome,
    error: string,
    now: Date,
  ): Promise<boolean> {
    const held = heldBy(job);
    const lastError = error.slice(0, LAST_ERROR_MAX_LENGTH);
    const released = { attemptsMade: outcome.attemptsMade, lastError, leaseToken: null, leaseUntil: null };
    if (outcome.status === WAITING) {
      const { count } = await db.backgroundJob.updateMany({
        where: held,
        data: { ...released, status: WAITING, runAt: outcome.runAt },
      });
      return count === 1;
    }
    const retention = retentionWhenFinished(job.removeOnFail as KeepJobs | null, now);
    if (retention.remove) return (await db.backgroundJob.deleteMany({ where: held })).count === 1;
    const { count } = await db.backgroundJob.updateMany({
      where: held,
      data: { ...released, status: FAILED, finishedAt: now, expiresAt: retention.expiresAt },
    });
    if (count === 1 && retention.keepNewest !== null)
      await this.keepNewest(db, job.queue, FAILED, retention.keepNewest);
    return count === 1;
  }

  /** Deletes the queue's finished jobs of `status` beyond the newest `count` (BullMQ's count retention). */
  private async keepNewest(db: Db, queue: JobQueue, status: BackgroundJobStatus, count: number): Promise<void> {
    const oldestKept = await db.backgroundJob.findFirst({
      where: { queue, status },
      orderBy: { finishedAt: 'desc' },
      skip: count - 1,
      select: { finishedAt: true },
    });
    if (!oldestKept?.finishedAt) return;
    await db.backgroundJob.deleteMany({ where: { queue, status, finishedAt: { lt: oldestKept.finishedAt } } });
  }
}

/** The job while the claim still holds it: a lease that ran out and was taken back no longer matches. */
function heldBy(job: ClaimedJob): Prisma.BackgroundJobWhereInput {
  return { queue: job.queue, id: job.id, status: ACTIVE, leaseToken: job.leaseToken };
}
