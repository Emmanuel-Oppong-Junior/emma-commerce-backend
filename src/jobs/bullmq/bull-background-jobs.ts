import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { JobOptions, JobQueue } from '../job-queues';
import { BackgroundJobs, CronSchedule, JobSnapshot, JobState } from '../background-jobs';

function snapshot(job: Job, state: string): JobSnapshot {
  return {
    id: String(job.id),
    name: job.name,
    state,
    attemptsMade: job.attemptsMade,
    maxAttempts: job.opts.attempts ?? 1,
    failedReason: job.failedReason,
    createdAt: new Date(job.timestamp),
    finishedAt: job.finishedOn ? new Date(job.finishedOn) : null,
  };
}

/** The job queue on Redis (STATE_BACKEND=redis, the default): BullMQ queues, run by the worker's @Processor classes. */
@Injectable()
export class BullBackgroundJobs extends BackgroundJobs {
  private readonly queues: Record<JobQueue, Queue>;

  constructor(
    @InjectQueue(JobQueue.NOTIFICATIONS) notifications: Queue,
    @InjectQueue(JobQueue.WEBHOOKS) webhooks: Queue,
    @InjectQueue(JobQueue.MAINTENANCE) maintenance: Queue,
    @InjectQueue(JobQueue.IMPORTS) imports: Queue,
  ) {
    super();
    this.queues = {
      [JobQueue.NOTIFICATIONS]: notifications,
      [JobQueue.WEBHOOKS]: webhooks,
      [JobQueue.MAINTENANCE]: maintenance,
      [JobQueue.IMPORTS]: imports,
    };
  }

  async add(queue: JobQueue, name: string, data: object, options?: JobOptions): Promise<string> {
    const job = await this.queues[queue].add(name, data, options);
    return String(job.id);
  }

  async find(queue: JobQueue, id: string): Promise<JobSnapshot | null> {
    const job = await this.queues[queue].getJob(id);
    return job ? snapshot(job, await job.getState()) : null;
  }

  async failed(queue: JobQueue, first: number): Promise<JobSnapshot[]> {
    const jobs = await this.queues[queue].getFailed(0, first - 1);
    return jobs.map((job) => snapshot(job, 'failed'));
  }

  /** BullMQ refuses (throws) to retry a job that left the failed set. */
  async retryFailed(queue: JobQueue, id: string): Promise<boolean> {
    const job = await this.queues[queue].getJob(id);
    if (!job) return false;
    await job.retry('failed', { resetAttemptsMade: true });
    return true;
  }

  async removeFailed(queue: JobQueue, id: string): Promise<boolean> {
    const job = await this.queues[queue].getJob(id);
    if (!job) return false;
    await job.remove();
    return true;
  }

  count(queue: JobQueue, states: readonly JobState[]): Promise<Partial<Record<JobState, number>>> {
    return this.queues[queue].getJobCounts(...states);
  }

  /**
   * Upserts a job scheduler per schedule (keyed and named by the job), then removes the queue's other schedulers:
   * they would keep producing ticks no processor knows. Both are idempotent, so every worker can do it at startup.
   */
  async replaceSchedules(queue: JobQueue, schedules: Record<string, CronSchedule>): Promise<string[]> {
    for (const [name, schedule] of Object.entries(schedules)) {
      await this.queues[queue].upsertJobScheduler(name, schedule, { name });
    }
    const current = new Set(Object.keys(schedules));
    const removed: string[] = [];
    for (const { key } of await this.queues[queue].getJobSchedulers()) {
      if (current.has(key)) continue;
      await this.queues[queue].removeJobScheduler(key);
      removed.push(key);
    }
    return removed;
  }
}
