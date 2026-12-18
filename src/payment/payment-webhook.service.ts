import { Injectable } from '@nestjs/common';
import { badRequest } from '../commons/refusals';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PaymentProvider, WebhookEvent } from '../generated/prisma/client';
import { LoggerService } from '../commons/logger.service';
import { describeErrorForLog } from '../commons/filters/error-classification';
import { JobQueue } from '../jobs/job-queues';
import { withJobMeta, WithJobMeta } from '../jobs/job-context';
import { AppMetrics } from '../observability/metrics';
import { PaymentService } from './payment.service';
import { WebhookEventRepository } from './webhook-event.repository';
import { PaymentProviderRegistry } from './providers/payment-provider.registry';
import { VerifiedEvent, WebhookHeaders, WebhookSignatureRejected } from './providers/payment-provider.port';
import { DisputesService } from './disputes/disputes.service';
import { storedDisputeNotice } from './disputes/dispute-notice';
import { ProviderRefundState, storedRefundNotice } from './refund-notice';
import { RefundsService } from '../returns/refunds.service';

export const PAYSTACK_WEBHOOK_JOB = 'paystack.webhook.v1';

export interface PaystackWebhookJobData {
  webhookEventId: string;
}

const CONTEXT = 'PaymentWebhook';

export type ReprocessOutcome = 'processed' | 'skipped' | 'failed';

@Injectable()
export class PaymentWebhookService {
  constructor(
    private readonly webhookEvents: WebhookEventRepository,
    private readonly paymentService: PaymentService,
    private readonly providers: PaymentProviderRegistry,
    private readonly logger: LoggerService,
    @InjectQueue(JobQueue.WEBHOOKS) private readonly webhookQueue: Queue,
    private readonly metrics: AppMetrics,
    private readonly disputes: DisputesService,
    private readonly refunds: RefundsService,
  ) {}

  /**
   * Verifies and stores one Paystack delivery, then queues its processing (job id = stored event id) and resolves
   * (HTTP 200) as soon as it is stored. Throws 401 for a bad signature (nothing stored). Processing runs in the
   * worker with retries and backoff; if queueing fails, the stored event is still picked up by the payment sweep.
   */
  async handlePaystackWebhook(rawBody: Buffer | undefined, headers: WebhookHeaders): Promise<void> {
    if (!rawBody?.length) throw badRequest('INVALID_WEBHOOK', 'Webhook body is empty');
    const provider = this.providers.get(PaymentProvider.PAYSTACK);
    let parsed: VerifiedEvent;
    try {
      parsed = await provider.parseWebhook(rawBody, headers);
    } catch (error) {
      if (error instanceof WebhookSignatureRejected) {
        this.logger.warn('Webhook rejected | reason: invalid signature', CONTEXT);
        this.metrics.recordWebhookFailure('invalid_signature');
      }
      throw error;
    }
    const { created, event } = await this.webhookEvents.record({ provider: provider.name, ...parsed });
    const summary = describeEvent(event);
    if (event.processedAt) {
      this.logger.log(`Webhook duplicate ignored | ${summary}`, CONTEXT);
      return;
    }
    this.logger.log(`Webhook ${created ? 'received' : 'redelivered before processing'} | ${summary}`, CONTEXT);

    if (!this.needsProcessing(event)) {
      this.logger.log(
        `Webhook stored without processing | ${summary} | reason: not a settling, final refund or dispute event`,
        CONTEXT,
      );
      await this.webhookEvents.markProcessed(event.id, 0);
      return;
    }
    await this.queueProcessing(event, summary);
  }

  /**
   * The worker's webhook job: one processing attempt for a stored event. Throws when settlement fails, so the queue
   * retries with backoff. Settlement is idempotent, so an event processed meanwhile (sweep, redelivery) is skipped.
   */
  async processStoredEvent(webhookEventId: string): Promise<void> {
    const event = await this.webhookEvents.findById(webhookEventId);
    if (!event) {
      this.logger.warn(`Webhook job skipped: stored event not found | id: ${webhookEventId}`, CONTEXT);
      return;
    }
    if (event.processedAt) return;
    const { outcome, error } = await this.processOnce(event);
    if (outcome === 'failed') throw new Error(`Webhook processing failed | ${describeEvent(event)} | ${error}`);
  }

  /**
   * One more processing attempt for an event that is stored but unprocessed, counted in its `attempts`, for the
   * payment sweep. Settlement is idempotent, so an event that was processed meanwhile changes nothing.
   */
  async reprocessStoredEvent(event: WebhookEvent): Promise<ReprocessOutcome> {
    return (await this.processOnce(event)).outcome;
  }

  /**
   * Settling events (with a reference) re-verify the payment; a refund's final events (processed, failed) settle the
   * refund; dispute events update the dispute record. A refund still in flight (pending, processing) needs nothing.
   */
  private needsProcessing(event: WebhookEvent): boolean {
    const settles = this.providers.get(event.provider).settlesPayment(event.event) && !!event.reference;
    const refund = storedRefundNotice(event.payload);
    if (refund) return refund.state !== ProviderRefundState.PENDING;
    return settles || storedDisputeNotice(event.payload) !== null;
  }

  private async processOnce(event: WebhookEvent): Promise<{ outcome: ReprocessOutcome; error?: string }> {
    const summary = describeEvent(event);
    if (!this.needsProcessing(event)) {
      await this.webhookEvents.markProcessed(event.id, 0);
      return { outcome: 'skipped' };
    }
    const dispute = storedDisputeNotice(event.payload);
    const refund = storedRefundNotice(event.payload);
    try {
      if (dispute) await this.disputes.applyProviderNotice(event.provider, dispute, event.id);
      else if (refund) await this.refunds.applyProviderNotice(refund);
      else await this.paymentService.verifyPayment(event.reference as string);
    } catch (error) {
      const lastError = describeErrorForLog(error);
      await this.webhookEvents.recordFailure(event.id, 1, lastError);
      this.metrics.recordWebhookFailure(dispute ? 'dispute_failed' : refund ? 'refund_failed' : 'settlement_failed');
      this.logger.warn(
        `Webhook processing failed | ${summary} | attempts: ${event.attempts + 1} | ${lastError}`,
        CONTEXT,
      );
      return { outcome: 'failed', error: lastError };
    }
    await this.webhookEvents.markProcessed(event.id, 1);
    this.logger.log(`Webhook processed | ${summary}`, CONTEXT);
    return { outcome: 'processed' };
  }

  private async queueProcessing(event: WebhookEvent, summary: string): Promise<void> {
    const data: WithJobMeta<PaystackWebhookJobData> = withJobMeta({ webhookEventId: event.id });
    try {
      await this.webhookQueue.add(PAYSTACK_WEBHOOK_JOB, data, { jobId: event.id });
      this.logger.log(`Webhook queued for processing | ${summary}`, CONTEXT);
    } catch (error) {
      this.logger.error(
        `Webhook stored but not queued; the payment sweep will process it | ${summary}`,
        describeErrorForLog(error),
        CONTEXT,
      );
    }
  }
}

function describeEvent(event: WebhookEvent): string {
  return `event: ${event.event} | reference: ${event.reference ?? 'none'} | id: ${event.id}`;
}
