import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { BackgroundJobStatus } from '../../generated/prisma/client';
import { JobOptions, JobQueue } from '../job-queues';
import { BackgroundJobs, CronSchedule, JobSnapshot, JobState } from '../background-jobs';
import { DatabaseJobsRepository, JobSnapshotRow } from './database-jobs.repository';
import { jobState, newJob } from './job-rules';

function snapshot(row: JobSnapshotRow, now: Date): JobSnapshot {
  return {
    id: row.id,
    name: row.name,
    state: jobState(row.status, row.runAt, now),
    attemptsMade: row.attemptsMade,
    maxAttempts: row.maxAttempts,
    failedReason: row.lastError ?? undefined,
    createdAt: row.createdAt,
    finishedAt: row.finishedAt,
  };
}

/**
 * The job queue in the database (STATE_BACKEND=database, ADR-0019 rule 4), for hosts without Redis: jobs are
 * BackgroundJob rows and schedules JobSchedule rows; the worker's DatabaseJobRunner claims and runs them.
 */
@Injectable()
export class DatabaseBackgroundJobs extends BackgroundJobs {
  constructor(private readonly repository: DatabaseJobsRepository) {
    super();
  }

  async add(queue: JobQueue, name: string, data: object, options: JobOptions = {}): Promise<string> {
    const job = newJob(queue, name, data, options, new Date(), randomUUID);
    await this.repository.insert(job);
    return job.id;
  }

  async find(queue: JobQueue, id: string): Promise<JobSnapshot | null> {
    const row = await this.repository.find(queue, id);
    return row ? snapshot(row, new Date()) : null;
  }

  async failed(queue: JobQueue, first: number): Promise<JobSnapshot[]> {
    const now = new Date();
    return (await this.repository.findFailed(queue, first)).map((row) => snapshot(row, now));
  }

  retryFailed(queue: JobQueue, id: string): Promise<boolean> {
    return this.repository.retryFailed(queue, id, new Date());
  }

  removeFailed(queue: JobQueue, id: string): Promise<boolean> {
    return this.repository.removeFailed(queue, id);
  }

  async count(queue: JobQueue, states: readonly JobState[]): Promise<Partial<Record<JobState, number>>> {
    const { byStatus, notDue } = await this.repository.countByStatus(queue, new Date());
    // Two reads, not one snapshot: a job falling due in between must not make the waiting count negative.
    const counts: Record<JobState, number> = {
      waiting: Math.max(0, (byStatus[BackgroundJobStatus.WAITING] ?? 0) - notDue),
      delayed: notDue,
      active: byStatus[BackgroundJobStatus.ACTIVE] ?? 0,
      completed: byStatus[BackgroundJobStatus.COMPLETED] ?? 0,
      failed: byStatus[BackgroundJobStatus.FAILED] ?? 0,
    };
    return Object.fromEntries(states.map((state) => [state, counts[state]]));
  }

  replaceSchedules(queue: JobQueue, schedules: Record<string, CronSchedule>): Promise<string[]> {
    const patterns = Object.fromEntries(Object.entries(schedules).map(([name, { pattern }]) => [name, pattern]));
    return this.repository.replaceSchedules(queue, patterns, new Date());
  }
}
