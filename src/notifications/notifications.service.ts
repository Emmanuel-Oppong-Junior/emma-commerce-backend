import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { LoggerService } from '../commons/logger.service';
import { JobOptions, JobQueue } from '../jobs/job-queues';
import { BackgroundJobs } from '../jobs/background-jobs';
import { withJobMeta } from '../jobs/job-context';
import { NotificationChannel } from '../generated/prisma/client';
import { EmailJobData, EmailJobName, TOKEN_EMAIL_JOB_OPTIONS } from './email-jobs';
import { PHONE_OTP_JOB_OPTIONS, READY_FOR_PICKUP_SMS_JOB_OPTIONS, SmsJobData } from './sms/sms-jobs';
import { NotificationRef, NotificationsRepository } from './notifications.repository';
import { SecurityChange, TemplateKey } from './templates/templates';

const CONTEXT = 'NotificationsService';

/**
 * Queues the messages that are not tied to a business transaction (sign-up, verification, password reset, the phone
 * code); the worker sends them with retries. Each first writes its Notification row (QUEUED), whose key travels in
 * the job. The email methods return at once and never fail the caller: a failure is logged (without the address or
 * token) and the row marked FAILED with QUEUE_ERROR.
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly jobs: BackgroundJobs,
    private readonly notifications: NotificationsRepository,
    private readonly logger: LoggerService,
  ) {}

  sendWelcomeEmail(userId: string, to: string, name: string): void {
    this.enqueueEmail('email.welcome.v1', 'account.welcome', userId, { to, name });
  }

  sendPasswordReset(userId: string, to: string, resetToken: string): void {
    this.enqueueEmail(
      'email.password_reset.v1',
      'account.password_reset',
      userId,
      { to, resetToken },
      TOKEN_EMAIL_JOB_OPTIONS,
    );
  }

  sendEmailVerification(userId: string, to: string, verificationToken: string, expiresInHours: number): void {
    this.enqueueEmail(
      'email.verification.v1',
      'account.email_verification',
      userId,
      { to, verificationToken, expiresInHours },
      TOKEN_EMAIL_JOB_OPTIONS,
    );
  }

  /** Tells the account's current address that a change to `newEmail` was requested (shown masked). */
  sendEmailChangeRequested(userId: string, to: string, newEmail: string): void {
    this.enqueueEmail('email.change_requested.v1', 'account.email_change_requested', userId, { to, newEmail });
  }

  /**
   * Tells the account a sign-in setting changed (P10-K.3), so an owner who did not do it can react. EMAIL_CHANGED goes
   * to the previous address (`to`), naming the new one masked.
   */
  sendSecurityNotice(userId: string, to: string, change: SecurityChange, newEmail?: string): void {
    this.enqueueEmail('email.security_notice.v1', 'account.security_changed', userId, {
      to,
      change,
      ...(newEmail && { newEmail }),
    });
  }

  /** Queues the phone verification SMS. Unlike the emails it fails the caller when it cannot be queued. */
  async queuePhoneOtpSms(userId: string, to: string, code: string, expiresInMinutes: number): Promise<void> {
    await this.queueDirect(
      'sms.phone_otp.v1',
      'account.phone_otp',
      NotificationChannel.SMS,
      userId,
      { to, code, expiresInMinutes },
      PHONE_OTP_JOB_OPTIONS,
    );
  }

  /** Queues a guest checkout's phone code (P6-G.1); the Notification row names the guest cart instead of an account. */
  async queueGuestPhoneOtpSms(cartId: string, to: string, code: string, expiresInMinutes: number): Promise<void> {
    await this.queueDirect(
      'sms.phone_otp.v1',
      'account.phone_otp',
      NotificationChannel.SMS,
      { type: 'GuestCart', id: cartId },
      { to, code, expiresInMinutes, guestCartId: cartId },
      PHONE_OTP_JOB_OPTIONS,
    );
  }

  /**
   * Queues a shipment milestone SMS (with the queue's retry options) under `jobId`, derived from the outbox event, so
   * the event job running again queues it once; the processor's sent marker keeps it to one send.
   */
  async queueShipmentSms(data: SmsJobData['sms.shipment_milestone.v1'], jobId: string): Promise<void> {
    await this.jobs.add(JobQueue.NOTIFICATIONS, 'sms.shipment_milestone.v1', withJobMeta(data), { jobId });
  }

  /** Queues a guest order's access link SMS (P10-K.2); the worker builds the link, so the job holds ids only. */
  async queueGuestOrderLinkSms(orderId: string): Promise<void> {
    await this.queueDirect(
      'sms.guest_order_link.v1',
      'order.guest_link',
      NotificationChannel.SMS,
      { type: 'Order', id: orderId },
      { orderId },
      { removeOnComplete: true },
    );
  }

  /** Queues the ready-for-pickup SMS under `jobId`, so the same notice is queued (and sent) once. */
  async queueReadyForPickupSms(jobId: string, data: SmsJobData['sms.ready_for_pickup.v1']): Promise<void> {
    await this.jobs.add(JobQueue.NOTIFICATIONS, 'sms.ready_for_pickup.v1', withJobMeta(data), {
      ...READY_FOR_PICKUP_SMS_JOB_OPTIONS,
      jobId,
    });
  }

  private enqueueEmail<N extends EmailJobName>(
    name: N,
    template: TemplateKey,
    userId: string,
    data: Omit<EmailJobData[N], 'userId' | 'dedupeKey'>,
    opts?: JobOptions,
  ): void {
    this.queueDirect(name, template, NotificationChannel.EMAIL, userId, data, opts).catch((error: unknown) => {
      this.logger.error(
        `Email could not be queued: ${name}`,
        error instanceof Error ? error.message : String(error),
        CONTEXT,
      );
    });
  }

  /** `recipient` is the account id, or for a guest what the message is about. */
  private async queueDirect(
    name: string,
    template: TemplateKey,
    channel: NotificationChannel,
    recipient: string | NotificationRef,
    data: object,
    opts?: JobOptions,
  ): Promise<void> {
    const dedupeKey = `direct:${randomUUID()}`;
    const userId = typeof recipient === 'string' ? recipient : null;
    const ref = typeof recipient === 'string' ? undefined : recipient;
    const row = await this.notifications.findOrCreate({ dedupeKey, userId, template, channel, ref });
    try {
      await this.jobs.add(
        JobQueue.NOTIFICATIONS,
        name,
        withJobMeta({ ...data, ...(userId && { userId }), dedupeKey }),
        opts,
      );
    } catch (error) {
      await this.notifications.markFailed(row.id, 'QUEUE_ERROR', false);
      throw error;
    }
  }
}
