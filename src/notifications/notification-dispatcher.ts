import { Injectable } from '@nestjs/common';
import {
  Notification,
  NotificationCategory,
  NotificationChannel,
  NotificationStatus,
} from '../generated/prisma/client';
import { LoggerService } from '../commons/logger.service';
import { EmailService } from './email/email.service';
import { SmsSender } from './sms/sms-sender';
import { SmsReceipt } from './sms/sms-provider.port';
import { AppMetrics, SmsOutcome } from '../observability/metrics';
import { NotificationErrorCode, NotificationRef, NotificationsRepository } from './notifications.repository';
import { mayDeliver } from './preferences/notification-preferences';
import { EmailContent, renderEmail, renderInApp, renderSms, TemplateData, TemplateKey } from './templates/templates';
import { DevOutbox } from './dev-outbox/dev-outbox';

const CONTEXT = 'NotificationDispatcher';

type Outgoing = { channel: 'EMAIL'; email: EmailContent } | { channel: 'SMS'; text: string };

export interface Delivery<K extends TemplateKey = TemplateKey> {
  /** Unique per message: a job that runs again finds the row and sends nothing more once it is SENT or SKIPPED. */
  dedupeKey: string;
  /** Null for a guest (P6-G.1): `ref` then names the guest order or cart the message is about. */
  userId: string | null;
  template: K;
  data: TemplateData[K];
  channel: NotificationChannel;
  /** The email address or E.164 phone; null when the customer has none (the row is SKIPPED with NO_ADDRESS). */
  to: string | null;
  /** Passed to the provider so it drops a repeat of a message it already accepted (the job id). */
  idempotencyKey?: string;
  /** What the notification is about: stored on the row; the in-app feed links to it. Required without a user. */
  ref?: NotificationRef;
}

/**
 * Sends one message through its channel and keeps its Notification row: QUEUED → SENT (with the provider message id),
 * SKIPPED (no consent at send time, no address, no provider outside production) or FAILED (then rethrows, so the job
 * retries). Consent is read now, not when the message was queued, so a withdrawal is effective at once. A message
 * skipped for want of a provider is kept in the dev outbox (never in production).
 */
@Injectable()
export class NotificationDispatcher {
  constructor(
    private readonly notifications: NotificationsRepository,
    private readonly email: EmailService,
    private readonly sms: SmsSender,
    private readonly logger: LoggerService,
    private readonly metrics: AppMetrics,
    private readonly devOutbox: DevOutbox,
  ) {}

  async deliver<K extends TemplateKey>(delivery: Delivery<K>): Promise<NotificationStatus> {
    if (delivery.userId === null && !delivery.ref) {
      throw new Error(`A notification without a user needs a ref | template: ${delivery.template}`);
    }
    const row = await this.notifications.findOrCreate(delivery);
    if (row.status === NotificationStatus.SENT || row.status === NotificationStatus.SKIPPED) return row.status;

    // Guests have no consent ledger, so they get transactional messages only.
    const { marketingConsent, phoneVerified } =
      row.category === NotificationCategory.TRANSACTIONAL || delivery.userId === null
        ? { marketingConsent: false, phoneVerified: false }
        : await this.notifications.consentFacts(delivery.userId, delivery.channel);
    if (!mayDeliver(row.category, delivery.channel, marketingConsent, phoneVerified)) {
      return this.skip(row, 'NO_CONSENT');
    }
    if (delivery.channel === NotificationChannel.IN_APP) {
      await this.notifications.markSentInApp(row.id, renderInApp(delivery.template, delivery.data), delivery.ref);
      return NotificationStatus.SENT;
    }
    if (!delivery.to) return this.skip(row, 'NO_ADDRESS');

    let outgoing: Outgoing;
    let sent: SmsReceipt | null;
    try {
      outgoing = this.render(delivery, await this.notifications.storeName());
      sent = await this.send(outgoing, delivery.to, delivery);
    } catch (error) {
      await this.notifications.markFailed(row.id, 'PROVIDER_ERROR', true);
      this.countSms(row, 'failed');
      throw error;
    }
    if (!sent) {
      await this.devOutbox.capture({
        notificationId: row.id,
        channel: outgoing.channel,
        template: delivery.template,
        to: delivery.to,
        subject: outgoing.channel === 'EMAIL' ? outgoing.email.subject : null,
        text: outgoing.channel === 'EMAIL' ? outgoing.email.text : outgoing.text,
      });
      return this.skip(row, 'NOT_CONFIGURED');
    }
    await this.notifications.markSent(row.id, sent.messageId || null, sent.status ?? null);
    this.countSms(row, 'sent');
    return NotificationStatus.SENT;
  }

  private render<K extends TemplateKey>(delivery: Delivery<K>, storeName: string): Outgoing {
    switch (delivery.channel) {
      case NotificationChannel.EMAIL:
        return { channel: 'EMAIL', email: renderEmail(delivery.template, delivery.data, storeName) };
      case NotificationChannel.SMS:
        return { channel: 'SMS', text: renderSms(delivery.template, delivery.data, storeName) };
      default:
        throw new Error(`Channel ${delivery.channel} is not sent through the dispatcher`);
    }
  }

  private send(outgoing: Outgoing, to: string, delivery: Delivery): Promise<SmsReceipt | null> {
    return outgoing.channel === 'EMAIL'
      ? this.email.send(to, outgoing.email, delivery.idempotencyKey)
      : this.sms.send(to, outgoing.text, delivery.template);
  }

  private countSms(row: Notification, outcome: SmsOutcome): void {
    if (row.channel === NotificationChannel.SMS) this.metrics.recordSms(row.templateKey, outcome);
  }

  private async skip(row: Notification, reason: NotificationErrorCode): Promise<NotificationStatus> {
    await this.notifications.markSkipped(row.id, reason);
    this.countSms(row, 'skipped');
    this.logger.log(
      `Notification skipped | id: ${row.id} | template: ${row.templateKey} | channel: ${row.channel} | reason: ${reason}`,
      CONTEXT,
    );
    return NotificationStatus.SKIPPED;
  }
}
