import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { LoggerService } from '../commons/logger.service';
import { JobQueue } from '../jobs/job-queues';
import { logFailedJob } from '../jobs/failed-job-log';
import { FailedJobAlerts } from '../jobs/failed-job-alerts';
import { runJobInContext } from '../jobs/job-context';
import { QueueJob } from '../jobs/background-jobs';
import { reportFailedJob } from '../observability/error-reporting';
import { AppMetrics } from '../observability/metrics';
import { PAYSTACK_WEBHOOK_JOB, PaymentWebhookService, PaystackWebhookJobData } from './payment-webhook.service';

const CONTEXT = 'PaymentWebhookProcessor';

/** Processes stored Paystack webhook events (job id = WebhookEvent id); a failure is retried with backoff. */
@Processor(JobQueue.WEBHOOKS)
export class PaymentWebhookProcessor extends WorkerHost {
  constructor(
    private readonly webhooks: PaymentWebhookService,
    private readonly logger: LoggerService,
    private readonly metrics: AppMetrics,
    private readonly failedJobAlerts: FailedJobAlerts,
  ) {
    super();
  }

  process(job: QueueJob<PaystackWebhookJobData>): Promise<void> {
    return runJobInContext(job, () =>
      this.metrics.observeJob(job, async () => {
        if (job.name !== PAYSTACK_WEBHOOK_JOB) throw new Error(`Unknown webhook job "${job.name}"`);
        await this.webhooks.processStoredEvent(job.data.webhookEventId);
      }),
    );
  }

  @OnWorkerEvent('failed')
  onFailed(job: QueueJob | undefined, error: Error): void {
    logFailedJob(this.logger, CONTEXT, job, error);
    reportFailedJob(job, error);
    this.failedJobAlerts.onFailed(job);
  }
}
