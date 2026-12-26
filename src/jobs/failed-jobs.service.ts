import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../commons/audit.service';
import { conflict, Refusal } from '../commons/refusals';
import { JobQueue } from './job-queues';
import { BackgroundJobs, JobSnapshot } from './background-jobs';
import { FailedJob } from './entities/failed-job.entity';

const FAILED_REASON_MAX_LENGTH = 500;
const EMAIL_PATTERN = /[^\s@<>"'()[\]]+@[^\s@<>"'()[\]]+\.[a-z]{2,}/gi;

/** Errors are written to avoid PII; masking addresses here is the second guard before they leave the server. */
export function sanitizeFailedReason(reason: string | undefined): string {
  return (reason ?? '').replace(EMAIL_PATTERN, '[email]').slice(0, FAILED_REASON_MAX_LENGTH);
}

export function toFailedJob(queue: JobQueue, job: JobSnapshot): FailedJob {
  return {
    queue,
    id: job.id,
    name: job.name,
    attemptsMade: job.attemptsMade,
    maxAttempts: job.maxAttempts,
    failedReason: sanitizeFailedReason(job.failedReason),
    createdAt: job.createdAt,
    failedAt: job.finishedAt,
  };
}

/** Failed-job visibility for operators: list a queue's failed set and send one job back for another full run. */
@Injectable()
export class FailedJobsService {
  constructor(
    private readonly auditService: AuditService,
    private readonly jobs: BackgroundJobs,
  ) {}

  async list(queue: JobQueue, first: number, actorId: string): Promise<FailedJob[]> {
    const jobs = await this.jobs.failed(queue, first);
    await this.auditService.log({
      entity: 'FailedJob',
      entityId: queue,
      action: 'VIEW',
      userId: actorId,
      details: { count: jobs.length },
    });
    return jobs.map((job) => toFailedJob(queue, job));
  }

  /**
   * Moves a failed job back to waiting with its attempt count reset, so it gets its full retries again. Consumers
   * are idempotent on the job id, so an email that did go out is not sent twice.
   * @throws NotFoundException if the job does not exist; ConflictException if it is not in the failed set.
   */
  async retry(queue: JobQueue, jobId: string, actorId: string): Promise<FailedJob> {
    const failed = toFailedJob(queue, await this.failedJob(queue, jobId, 'retried'));
    if (!(await this.jobs.retryFailed(queue, jobId))) throw noLongerFailed(jobId, 'retried');
    await this.auditService.log({
      entity: 'FailedJob',
      entityId: `${queue}:${jobId}`,
      action: 'RETRY',
      userId: actorId,
      details: { name: failed.name, attemptsMade: failed.attemptsMade },
    });
    return failed;
  }

  /**
   * Removes a failed job that no longer matters from the failed set (P11-A.2, UAT-124); audited with what it was.
   * @throws NotFoundException if the job does not exist; ConflictException if it is not in the failed set.
   */
  async dismiss(queue: JobQueue, jobId: string, actorId: string): Promise<FailedJob> {
    const failed = toFailedJob(queue, await this.failedJob(queue, jobId, 'dismissed'));
    if (!(await this.jobs.removeFailed(queue, jobId))) throw noLongerFailed(jobId, 'dismissed');
    await this.auditService.log({
      entity: 'FailedJob',
      entityId: `${queue}:${jobId}`,
      action: 'DISMISS',
      userId: actorId,
      details: { name: failed.name, attemptsMade: failed.attemptsMade, failedReason: failed.failedReason },
    });
    return failed;
  }

  private async failedJob(queue: JobQueue, jobId: string, verb: string): Promise<JobSnapshot> {
    const job = await this.jobs.find(queue, jobId);
    if (!job) throw new NotFoundException(`Job "${jobId}" not found in queue ${queue}`);
    if (job.state !== 'failed') {
      throw conflict(
        Refusal.INVALID_STATUS_TRANSITION,
        `Job "${jobId}" is ${job.state}; only failed jobs can be ${verb}`,
        { status: job.state },
      );
    }
    return job;
  }
}

/** Another request retried or dismissed it between the check and the change. */
function noLongerFailed(jobId: string, verb: string) {
  return conflict(
    Refusal.INVALID_STATUS_TRANSITION,
    `Job "${jobId}" is no longer failed; only failed jobs can be ${verb}`,
  );
}
