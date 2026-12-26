import { Injectable } from '@nestjs/common';
import { ExpiringKeys } from '../shared-state/expiring-keys';
import { LoggerService } from '../commons/logger.service';
import { StaffAlerts } from '../notifications/staff-alerts';
import { QueueJob } from './background-jobs';

/** At most one alert per queue in this time, however many of its jobs fail (a burst must not flood the staff). */
export const FAILED_JOB_ALERT_WINDOW_MS = 60 * 60 * 1000;
const CONTEXT = 'FailedJobAlerts';

/**
 * Tells the active `jobs.manage` holders (email and feed, through `StaffAlerts`) when a job spends its attempts and
 * lands in the failed set (P11-A.2, UAT-124), for a store without Prometheus alerting.
 */
@Injectable()
export class FailedJobAlerts {
  constructor(
    private readonly keys: ExpiringKeys,
    private readonly staffAlerts: StaffAlerts,
    private readonly logger: LoggerService,
  ) {}

  /**
   * For a processor's `failed` event, which cannot wait: the alert runs on its own and a failure to send it is
   * logged (ids only), never thrown into the worker.
   */
  onFailed(job: QueueJob | undefined): void {
    this.alertIfExhausted(job).catch((error: unknown) => {
      this.logger.error(
        `Failed-job alert not sent | queue: ${job?.queueName} | id: ${job?.id} | ${error instanceof Error ? error.message : String(error)}`,
        undefined,
        CONTEXT,
      );
    });
  }

  async alertIfExhausted(job: QueueJob | undefined, now = Date.now()): Promise<void> {
    if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
    const windowStart = now - (now % FAILED_JOB_ALERT_WINDOW_MS);
    const claimed = await this.keys.setIfAbsent(
      `jobs:failed-alert:${job.queueName}`,
      String(windowStart),
      FAILED_JOB_ALERT_WINDOW_MS,
    );
    if (!claimed) return;
    await this.staffAlerts.jobsFailed(
      { queue: job.queueName, jobName: job.name },
      `jobs-failed:${job.queueName}:${windowStart}`,
    );
  }
}
