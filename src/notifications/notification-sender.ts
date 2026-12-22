import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { LoggerService } from '../commons/logger.service';
import { DirectNotificationRef, EmailJobData } from './email-jobs';
import { DomainEventJobData } from '../outbox/domain-events';
import {
  FulfillmentType,
  NotificationChannel,
  OrderStatus,
  PaymentMethod,
  PaymentReviewReason,
  RefundReason,
  RefundStatus,
  ReturnStatus,
  ShipmentStatus,
} from '../generated/prisma/client';
import { OWNER_ROLE_KEY } from '../iam/authorization/permissions';
import { REFUND_REASON_LABELS } from '../returns/refund-reason';
import { SmsJobData } from './sms/sms-jobs';
import { ReadyForPickupNotifier } from './ready-for-pickup.notifier';
import { LowStockAlertsService } from '../inventory/low-stock/low-stock-alerts.service';
import { verifiedPhoneOf } from '../phone-verification/phone-otp';
import { NotificationsService } from './notifications.service';
import { SHIPMENT_SMS_STATUSES, shipmentSmsRecipient } from './sms/shipment-sms';
import { DeliveryCodes } from '../delivery/code/delivery-codes.service';
import { deliveryCodeDispatch } from '../delivery/code/delivery-code';
import { NotificationDispatcher } from './notification-dispatcher';
import { ReturnDecision, TemplateData, TemplateKey } from './templates/templates';
import { NotificationRef } from './notifications.repository';
import { maskEmail } from './email/email.service';
import { MarketingLinks } from './marketing-links';
import { variantLabel } from '../cart/abandoned/abandoned-cart';
import { GuestOrderAccess } from '../guest-checkout/guest-order-access';
import { cancellationRefundKey } from '../returns/refund.repository';
import { StaffAlerts } from './staff-alerts';

/** The order fields a customer message needs: who it goes to (account, or guest contact) and what it says. */
interface OrderRecipient {
  id: string;
  userId: string | null;
  contactEmail: string | null;
  guestPhone: string | null;
  user: { email: string } | null;
}

const CONTEXT = 'NotificationSender';
const REFUND_SENDERS_PERMISSION = 'order.refund';
// READY_FOR_PICKUP has its own email and SMS (ReadyForPickupNotifier, P5-E.1).
const EMAILED_SHIPMENT_STATUSES: ShipmentStatus[] = [ShipmentStatus.OUT_FOR_DELIVERY];
/**
 * The in-app feed (P6-N.4) gets what a customer acts on: order placed, payment received, out for delivery, delivered,
 * ready for pickup (ReadyForPickupNotifier), refund sent and a late payment to be refunded (UAT-135). Completion
 * and tracking-number edits stay email only.
 */
const IN_APP_SHIPMENT_STATUSES: ShipmentStatus[] = [ShipmentStatus.OUT_FOR_DELIVERY, ShipmentStatus.DELIVERED];

const RETURN_DECISIONS: readonly ReturnStatus[] = [
  ReturnStatus.APPROVED,
  ReturnStatus.REJECTED,
  ReturnStatus.RECEIVED,
  ReturnStatus.EXCHANGED,
];

function isReturnDecision(status: ReturnStatus): status is ReturnDecision {
  return RETURN_DECISIONS.includes(status);
}

/** The refund of a payment that arrived after its order closed (UAT-135), told in its own words. */
function isLatePaymentRefund(refund: { reason: RefundReason; attempt: { reviewReason: PaymentReviewReason | null } }) {
  return (
    refund.reason === RefundReason.PAYMENT_NOT_ACCEPTED &&
    refund.attempt.reviewReason === PaymentReviewReason.ORDER_NOT_PAYABLE
  );
}

/** Where the password-reset link sends the customer; the token goes in the fragment, which browsers never send on. */
export function passwordResetUrl(frontendUrl: string, resetToken: string): string {
  return `${frontendUrl.replace(/\/+$/, '')}/reset-password#token=${encodeURIComponent(resetToken)}`;
}

/** Where the email-verification link sends the customer (UAT-115); the token goes in the fragment, as for resets. */
export function emailVerificationUrl(frontendUrl: string, verificationToken: string): string {
  return `${frontendUrl.replace(/\/+$/, '')}/verify-email#token=${encodeURIComponent(verificationToken)}`;
}

/**
 * Turns one notifications-queue job into the messages it stands for, each rendered from the template registry and
 * recorded as a Notification row by the dispatcher. Outbox events carry ids only, so the recipient is read when
 * sending; direct jobs carry their recipient. Throws on a failed send so the queue retries. A guest order (P6-G.1) is
 * emailed at its contact email when it has one and texted at its verified phone (placed, with its access link, and
 * paid); it has no in-app feed, and its rows name the order instead of an account.
 */
@Injectable()
export class NotificationSender {
  private readonly frontendUrl: string;
  private readonly resetTokenMinutes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatcher: NotificationDispatcher,
    private readonly logger: LoggerService,
    private readonly lowStockAlerts: LowStockAlertsService,
    private readonly notifications: NotificationsService,
    private readonly readyForPickup: ReadyForPickupNotifier,
    private readonly deliveryCodes: DeliveryCodes,
    private readonly marketingLinks: MarketingLinks,
    private readonly guestOrderAccess: GuestOrderAccess,
    private readonly staffAlerts: StaffAlerts,
    config: ConfigService,
  ) {
    this.frontendUrl = config.getOrThrow<string>('FRONTEND_URL');
    this.resetTokenMinutes = Math.round(config.getOrThrow<number>('JWT_RESET_TOKEN_TTL') / 60);
  }

  async send(jobName: string, data: unknown, jobId: string): Promise<void> {
    switch (jobName) {
      case 'order.placed.v1': {
        const { payload } = data as DomainEventJobData<'order.placed.v1'>;
        const order = await this.findOrder(payload.orderId, jobName);
        if (!order) return;
        const placed: TemplateData['order.placed'] = {
          orderNumber: order.orderNumber,
          currency: order.currency,
          lines: order.items.map((item) => ({
            productName: item.productName,
            quantity: item.quantity,
            lineTotal: item.lineTotal.toFixed(2),
          })),
          shippingTotal: order.shippingTotal?.toFixed(2) ?? null,
          discountTotal: order.discountTotal?.toFixed(2) ?? null,
          grandTotal: order.grandTotal.toFixed(2),
          cashOnDelivery: order.paymentMethod === PaymentMethod.CASH_ON_DELIVERY,
        };
        if (order.userId === null) {
          const guestPlaced = { ...placed, orderUrl: this.guestOrderAccess.urlFor(order.id) };
          await this.emailOrder(order, jobId, 'order.guest_placed', guestPlaced);
          await this.smsGuestOrder(order, jobId, 'order.guest_placed', guestPlaced);
          return;
        }
        await this.emailOrder(order, jobId, 'order.placed', placed);
        await this.inAppOrder(order, jobId, 'order.placed', placed);
        return;
      }
      case 'order.status_changed.v1': {
        const { payload } = data as DomainEventJobData<'order.status_changed.v1'>;
        const order = await this.findOrder(payload.orderId, jobName);
        if (!order) return;
        await this.emailOrder(order, jobId, 'order.updated', {
          orderNumber: order.orderNumber,
          status: payload.status,
          trackingNumber: payload.trackingNumber,
        });
        return;
      }
      case 'order.shipment_updated.v1':
      case 'shipment.tracking_updated.v1': {
        const { payload } = data as DomainEventJobData<'shipment.tracking_updated.v1'>;
        const order = await this.findOrder(payload.orderId, jobName);
        if (!order) return;
        await this.emailOrder(order, jobId, 'shipment.dispatched', {
          orderNumber: order.orderNumber,
          trackingNumber: payload.trackingNumber,
        });
        return;
      }
      case 'order.status_changed.v2': {
        const { payload } = data as DomainEventJobData<'order.status_changed.v2'>;
        if (payload.to === OrderStatus.CANCELLED || payload.to === OrderStatus.EXPIRED) {
          return this.sendOrderClosed(payload.orderId, payload.to, jobId, jobName);
        }
        if (payload.to !== OrderStatus.COMPLETED) return;
        const order = await this.findOrder(payload.orderId, jobName);
        if (!order) return;
        await this.emailOrder(order, jobId, 'order.completed', { orderNumber: order.orderNumber });
        return;
      }
      case 'shipment.status_changed.v1': {
        const { payload } = data as DomainEventJobData<'shipment.status_changed.v1'>;
        if (payload.status === ShipmentStatus.READY_FOR_PICKUP) {
          return this.readyForPickup.notify(payload.orderId, jobId);
        }
        if (payload.status === ShipmentStatus.FAILED_DELIVERY) return this.sendDeliveryFailed(payload, jobId, jobName);
        if (SHIPMENT_SMS_STATUSES.includes(payload.status)) {
          const { orderId, shipmentId, status } = payload;
          await this.notifications.queueShipmentSms({ orderId, shipmentId, status }, `${jobId}-sms`);
        }
        const emailed = EMAILED_SHIPMENT_STATUSES.includes(payload.status);
        if (!emailed && !IN_APP_SHIPMENT_STATUSES.includes(payload.status)) return;
        const order = await this.findOrder(payload.orderId, jobName);
        if (!order) return;
        if (payload.status === ShipmentStatus.DELIVERED) {
          const handedOver =
            order.fulfillmentType === FulfillmentType.PICKUP ? 'shipment.collected' : 'shipment.delivered';
          await this.inAppOrder(order, jobId, handedOver, { orderNumber: order.orderNumber });
          return;
        }
        const outForDelivery = {
          orderNumber: order.orderNumber,
          carrier: payload.carrier ?? null,
          trackingNumber: payload.trackingNumber,
          deliveryCode: null,
        };
        if (emailed) await this.emailOrder(order, jobId, 'shipment.out_for_delivery', outForDelivery);
        await this.inAppOrder(order, jobId, 'shipment.out_for_delivery', outForDelivery);
        return;
      }
      case 'payment.succeeded.v1': {
        const { payload } = data as DomainEventJobData<'payment.succeeded.v1'>;
        const order = await this.findOrder(payload.orderId, jobName);
        if (!order) return;
        const received = { orderNumber: order.orderNumber, amount: payload.amount, currency: order.currency };
        await this.emailOrder(order, jobId, 'payment.received', received);
        await this.inAppOrder(order, jobId, 'payment.received', received);
        await this.smsGuestOrder(order, jobId, 'payment.received', received);
        return;
      }
      case 'refund.succeeded.v1': {
        const { payload } = data as DomainEventJobData<'refund.succeeded.v1'>;
        const refund = await this.findRefund(payload.refundId, jobName);
        const order = refund && (await this.findOrder(payload.orderId, jobName));
        if (!refund || !order) return;
        if (isLatePaymentRefund(refund)) {
          const refunded = {
            orderNumber: order.orderNumber,
            amount: refund.amount.toFixed(2),
            currency: refund.currency,
          };
          await this.emailOrder(order, jobId, 'payment.late_refunded', refunded);
          await this.inAppOrder(order, jobId, 'payment.late_refunded', refunded);
          await this.smsGuestOrder(order, jobId, 'payment.late_refunded', refunded);
          return;
        }
        const processed = {
          orderNumber: order.orderNumber,
          amount: refund.amount.toFixed(2),
          currency: refund.currency,
          reasonLabel: REFUND_REASON_LABELS[refund.reason],
          lines: refund.lines.map((line) => ({ productName: line.orderItem.productName, quantity: line.quantity })),
          includesShipping: refund.shippingAmount.gt(0),
        };
        await this.emailOrder(order, jobId, 'refund.processed', processed);
        await this.inAppOrder(order, jobId, 'refund.processed', processed);
        return;
      }
      case 'payment.received_after_close.v1': {
        const { payload } = data as DomainEventJobData<'payment.received_after_close.v1'>;
        const order = await this.findOrder(payload.orderId, jobName);
        if (!order) return;
        const late: TemplateData['payment.late_received'] = {
          orderNumber: order.orderNumber,
          amount: payload.amount,
          currency: order.currency,
          closedAs: payload.closedAs,
        };
        await this.emailOrder(order, jobId, 'payment.late_received', late);
        await this.inAppOrder(order, jobId, 'payment.late_received', late);
        await this.smsGuestOrder(order, jobId, 'payment.late_received', late);
        return;
      }
      case 'refund.awaiting_staff.v1': {
        const { payload } = data as DomainEventJobData<'refund.awaiting_staff.v1'>;
        return this.announceRefundAwaiting(payload.refundId, jobId);
      }
      case 'payment.dispute_opened.v1':
        return this.staffAlerts.disputeOpened(data as DomainEventJobData<'payment.dispute_opened.v1'>, jobId);
      case 'cod.remittance_discrepancy.v1':
        return this.staffAlerts.remittanceDiscrepancy(
          data as DomainEventJobData<'cod.remittance_discrepancy.v1'>,
          jobId,
        );
      case 'return.status_changed.v1': {
        const { payload } = data as DomainEventJobData<'return.status_changed.v1'>;
        return this.sendReturnDecision(payload, jobId, jobName);
      }
      case 'product_question.answered.v1': {
        const { payload } = data as DomainEventJobData<'product_question.answered.v1'>;
        return this.sendQuestionAnswered(payload.questionId, jobId);
      }
      case 'review.replied.v1': {
        const { payload } = data as DomainEventJobData<'review.replied.v1'>;
        return this.sendReviewReplied(payload.reviewId, jobId);
      }
      case 'support.thread_replied.v1': {
        const { payload } = data as DomainEventJobData<'support.thread_replied.v1'>;
        return this.sendSupportReply(payload, jobId);
      }
      case 'loyalty.points_expiring.v1': {
        const { payload } = data as DomainEventJobData<'loyalty.points_expiring.v1'>;
        return this.sendPointsExpiring(payload, jobId);
      }
      case 'inventory.low_stock.v1': {
        // Staff are emailed in the next digest (LowStockDigestTask), one pending alert per variant and location.
        const { eventId, payload } = data as DomainEventJobData<'inventory.low_stock.v1'>;
        await this.lowStockAlerts.recordPending(eventId, payload);
        return;
      }
      case 'inventory.low_stock_digest.v1': {
        const { payload } = data as DomainEventJobData<'inventory.low_stock_digest.v1'>;
        const recipient = await this.prisma.user.findUnique({
          where: { id: payload.recipientId },
          select: { id: true, email: true, isActive: true },
        });
        if (!recipient?.isActive) {
          this.logger.warn(
            `No email sent: digest recipient gone or inactive | digestId: ${payload.digestId} | userId: ${payload.recipientId}`,
            CONTEXT,
          );
          return;
        }
        const sections = await this.lowStockAlerts.digestSections(payload.digestId);
        await this.dispatcher.deliver({
          dedupeKey: `${jobId}:${NotificationChannel.EMAIL}`,
          userId: recipient.id,
          template: 'inventory.low_stock_digest',
          data: { sections },
          channel: NotificationChannel.EMAIL,
          to: recipient.email,
          idempotencyKey: jobId,
        });
        return;
      }
      case 'cart.abandoned_reminder.v1': {
        const { payload } = data as DomainEventJobData<'cart.abandoned_reminder.v1'>;
        return this.sendAbandonedCartReminder(payload.userId, jobId);
      }
      case 'email.welcome.v1': {
        const job = data as EmailJobData['email.welcome.v1'];
        return this.emailDirect(job, jobId, 'account.welcome', { name: job.name || null });
      }
      case 'email.verification.v1': {
        const job = data as EmailJobData['email.verification.v1'];
        return this.emailDirect(job, jobId, 'account.email_verification', {
          verifyUrl: emailVerificationUrl(this.frontendUrl, job.verificationToken),
          expiresInHours: job.expiresInHours,
        });
      }
      case 'email.change_requested.v1': {
        const job = data as EmailJobData['email.change_requested.v1'];
        return this.emailDirect(job, jobId, 'account.email_change_requested', {
          maskedNewEmail: maskEmail(job.newEmail),
        });
      }
      case 'email.security_notice.v1': {
        const job = data as EmailJobData['email.security_notice.v1'];
        return this.emailDirect(job, jobId, 'account.security_changed', {
          change: job.change,
          maskedNewEmail: job.newEmail ? maskEmail(job.newEmail) : null,
        });
      }
      case 'email.password_reset.v1': {
        const job = data as EmailJobData['email.password_reset.v1'];
        return this.emailDirect(job, jobId, 'account.password_reset', {
          resetUrl: passwordResetUrl(this.frontendUrl, job.resetToken),
          expiresInMinutes: this.resetTokenMinutes,
        });
      }
      case 'sms.phone_otp.v1': {
        const job = data as SmsJobData['sms.phone_otp.v1'];
        if (job.guestCartId) {
          await this.dispatcher.deliver({
            dedupeKey: job.dedupeKey ?? `${jobId}:${NotificationChannel.SMS}`,
            userId: null,
            template: 'account.phone_otp',
            data: { code: job.code, expiresInMinutes: job.expiresInMinutes },
            channel: NotificationChannel.SMS,
            to: job.to,
            ref: { type: 'GuestCart', id: job.guestCartId },
          });
          return;
        }
        const userId = job.userId ?? (await this.userIdByPhone(job.to));
        if (!userId) {
          this.logger.warn(`No SMS sent: no account for the phone | job: ${jobName} | jobId: ${jobId}`, CONTEXT);
          return;
        }
        await this.dispatcher.deliver({
          dedupeKey: job.dedupeKey ?? `${jobId}:${NotificationChannel.SMS}`,
          userId,
          template: 'account.phone_otp',
          data: { code: job.code, expiresInMinutes: job.expiresInMinutes },
          channel: NotificationChannel.SMS,
          to: job.to,
        });
        return;
      }
      case 'sms.shipment_milestone.v1':
        return this.sendShipmentSms(data as SmsJobData['sms.shipment_milestone.v1'], jobId);
      case 'sms.guest_order_link.v1': {
        const job = data as SmsJobData['sms.guest_order_link.v1'];
        const order = await this.prisma.order.findUnique({
          where: { id: job.orderId },
          select: { orderNumber: true, userId: true, guestPhone: true },
        });
        // Attached to an account (or gone) since it was queued: the row is skipped without an address.
        const guestPhone = order?.userId === null ? order.guestPhone : null;
        await this.dispatcher.deliver({
          dedupeKey: job.dedupeKey ?? `${jobId}:${NotificationChannel.SMS}`,
          userId: null,
          template: 'order.guest_link',
          data: { orderNumber: order?.orderNumber ?? 0, orderUrl: this.guestOrderAccess.urlFor(job.orderId) },
          channel: NotificationChannel.SMS,
          to: guestPhone,
          ref: { type: 'Order', id: job.orderId },
        });
        return;
      }
      case 'sms.ready_for_pickup.v1': {
        const { to, notice, userId, guestOrderId } = data as SmsJobData['sms.ready_for_pickup.v1'];
        if (guestOrderId) {
          await this.dispatcher.deliver({
            dedupeKey: `${jobId}:${NotificationChannel.SMS}`,
            userId: null,
            template: 'shipment.ready_for_pickup',
            data: notice,
            channel: NotificationChannel.SMS,
            to,
            ref: { type: 'Order', id: guestOrderId },
          });
          return;
        }
        const recipientId = userId ?? (await this.userIdByOrderNumber(notice.orderNumber));
        if (!recipientId) {
          this.logger.warn(`No SMS sent: pickup order not found | orderNumber: ${notice.orderNumber}`, CONTEXT);
          return;
        }
        await this.dispatcher.deliver({
          dedupeKey: `${jobId}:${NotificationChannel.SMS}`,
          userId: recipientId,
          template: 'shipment.ready_for_pickup',
          data: notice,
          channel: NotificationChannel.SMS,
          to,
        });
        return;
      }
      default:
        throw new Error(`Unknown notification job "${jobName}"`);
    }
  }

  /**
   * A cancelled or expired order (P10-K.3): email and feed for an account, email (if given) and SMS for a guest. A
   * cancelled paid order names the refund opened with the cancellation; the refund itself is told when it is sent.
   */
  private async sendOrderClosed(
    orderId: string,
    to: typeof OrderStatus.CANCELLED | typeof OrderStatus.EXPIRED,
    jobId: string,
    jobName: string,
  ): Promise<void> {
    const order = await this.findOrder(orderId, jobName);
    if (!order) return;
    if (to === OrderStatus.EXPIRED) {
      const expired = { orderNumber: order.orderNumber };
      await this.emailOrder(order, jobId, 'order.expired', expired);
      await this.inAppOrder(order, jobId, 'order.expired', expired);
      await this.smsGuestOrder(order, jobId, 'order.expired', expired);
      return;
    }
    const refund = await this.prisma.refund.findUnique({
      where: { idempotencyKey: cancellationRefundKey(orderId) },
      select: { amount: true, currency: true, status: true },
    });
    const cancelled = {
      orderNumber: order.orderNumber,
      refundAmount: refund && refund.status !== RefundStatus.FAILED ? refund.amount.toFixed(2) : null,
      currency: refund?.currency ?? order.currency,
    };
    await this.emailOrder(order, jobId, 'order.cancelled', cancelled);
    await this.inAppOrder(order, jobId, 'order.cancelled', cancelled);
    await this.smsGuestOrder(order, jobId, 'order.cancelled', cancelled);
  }

  /**
   * A failed delivery attempt (UAT-047): SMS, email and feed to the customer; staff holding order.fulfil are alerted
   * to call them back (P11-O.2). Pickups never "fail delivery" to the customer.
   */
  private async sendDeliveryFailed(
    payload: DomainEventJobData<'shipment.status_changed.v1'>['payload'],
    jobId: string,
    jobName: string,
  ): Promise<void> {
    const { orderId, shipmentId, status } = payload;
    await this.staffAlerts.deliveryFailed(payload, jobId);
    const order = await this.findOrder(orderId, jobName);
    if (!order) return;
    if (order.fulfillmentType !== FulfillmentType.DELIVERY) {
      this.logger.log(`No failed-delivery notice for a pickup order | orderId: ${orderId}`, CONTEXT);
      return;
    }
    await this.notifications.queueShipmentSms({ orderId, shipmentId, status }, `${jobId}-sms`);
    await this.emailOrder(order, jobId, 'shipment.delivery_failed', { orderNumber: order.orderNumber });
    await this.inAppOrder(order, jobId, 'shipment.delivery_failed', { orderNumber: order.orderNumber });
  }

  /** A return decision the customer is told about (P10-K.3): email and feed, linking to the order. */
  private async sendReturnDecision(
    payload: DomainEventJobData<'return.status_changed.v1'>['payload'],
    jobId: string,
    jobName: string,
  ): Promise<void> {
    if (!isReturnDecision(payload.status)) return;
    const [order, request] = await Promise.all([
      this.findOrder(payload.orderId, jobName),
      this.prisma.returnRequest.findUnique({
        where: { id: payload.returnRequestId },
        select: { rejectionReason: true, replacementOrder: { select: { orderNumber: true } } },
      }),
    ]);
    if (!order || !request) return;
    const decision: TemplateData['return.status_changed'] = {
      orderNumber: order.orderNumber,
      status: payload.status,
      rejectionReason: payload.status === ReturnStatus.REJECTED ? request.rejectionReason : null,
      replacementOrderNumber: request.replacementOrder?.orderNumber ?? null,
    };
    await this.emailOrder(order, jobId, 'return.status_changed', decision);
    await this.inAppOrder(order, jobId, 'return.status_changed', decision);
  }

  /** The asker of a product question, told of the store's first answer (P10-K.3). */
  private async sendQuestionAnswered(questionId: string, jobId: string): Promise<void> {
    const question = await this.prisma.productQuestion.findUnique({
      where: { id: questionId },
      select: {
        body: true,
        answer: true,
        userId: true,
        user: { select: { email: true } },
        product: { select: { name: true } },
      },
    });
    if (!question?.answer) {
      this.logger.warn(`No notice sent: question gone or unanswered | questionId: ${questionId}`, CONTEXT);
      return;
    }
    const data = { productName: question.product.name, question: question.body, answer: question.answer };
    await this.toAccount(question.userId, question.user.email, jobId, 'product_question.answered', data, {
      type: 'ProductQuestion',
      id: questionId,
    });
  }

  /** The author of a review, told of the store's first reply (P10-K.3). */
  private async sendReviewReplied(reviewId: string, jobId: string): Promise<void> {
    const review = await this.prisma.review.findUnique({
      where: { id: reviewId },
      select: { reply: true, userId: true, user: { select: { email: true } }, product: { select: { name: true } } },
    });
    if (!review?.reply) {
      this.logger.warn(`No notice sent: review gone or reply removed | reviewId: ${reviewId}`, CONTEXT);
      return;
    }
    await this.toAccount(
      review.userId,
      review.user.email,
      jobId,
      'review.replied',
      { productName: review.product.name, reply: review.reply },
      { type: 'Review', id: reviewId },
    );
  }

  /** The customer of a support conversation, told of a staff reply (P10-K.4): email and feed. */
  private async sendSupportReply(
    { threadId, messageId }: DomainEventJobData<'support.thread_replied.v1'>['payload'],
    jobId: string,
  ): Promise<void> {
    const message = await this.prisma.supportMessage.findUnique({
      where: { id: messageId },
      select: {
        body: true,
        staffDisplayName: true,
        thread: {
          select: {
            subject: true,
            customerId: true,
            customer: { select: { email: true, isActive: true } },
            order: { select: { orderNumber: true } },
          },
        },
      },
    });
    if (!message?.thread.customer.isActive) {
      this.logger.log(`No support reply notice: thread gone or account inactive | threadId: ${threadId}`, CONTEXT);
      return;
    }
    const { thread } = message;
    await this.toAccount(
      thread.customerId,
      thread.customer.email,
      jobId,
      'support.replied',
      {
        subject: thread.subject,
        orderNumber: thread.order?.orderNumber ?? null,
        staffName: message.staffDisplayName ?? '',
        reply: message.body,
      },
      { type: 'SupportThread', id: threadId },
    );
  }

  /** Points about to expire (P10-K.3): email and feed, unless the account was deactivated since. */
  private async sendPointsExpiring(
    { userId, points, expiresAt }: DomainEventJobData<'loyalty.points_expiring.v1'>['payload'],
    jobId: string,
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, isActive: true } });
    if (!user?.isActive) {
      this.logger.log(`No points-expiry notice: account gone or inactive | userId: ${userId}`, CONTEXT);
      return;
    }
    await this.toAccount(userId, user.email, jobId, 'loyalty.points_expiring', { points, expiresOn: expiresAt });
  }

  /** An account's email and feed entry for the same event, keyed on the job. */
  private async toAccount<K extends TemplateKey>(
    userId: string,
    email: string,
    jobId: string,
    template: K,
    data: TemplateData[K],
    ref?: NotificationRef,
  ): Promise<void> {
    await this.dispatcher.deliver({
      dedupeKey: `${jobId}:${NotificationChannel.EMAIL}`,
      userId,
      template,
      data,
      channel: NotificationChannel.EMAIL,
      to: email,
      idempotencyKey: jobId,
      ...(ref && { ref }),
    });
    await this.dispatcher.deliver({
      dedupeKey: `${jobId}:${NotificationChannel.IN_APP}`,
      userId,
      template,
      data,
      channel: NotificationChannel.IN_APP,
      to: null,
      ...(ref && { ref }),
    });
  }

  private async sendShipmentSms(
    { orderId, shipmentId, status }: SmsJobData['sms.shipment_milestone.v1'],
    jobId: string,
  ) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: {
        carrier: true,
        trackingNumber: true,
        status: true,
        riderId: true,
        dispatchedAt: true,
        order: {
          select: {
            orderNumber: true,
            userId: true,
            fulfillmentType: true,
            contactPhone: true,
            guestPhone: true,
            shippingAddressSnapshot: true,
            user: { select: { phoneNumber: true, phoneVerifiedAt: true, phoneVerifiedNumber: true } },
          },
        },
      },
    });
    if (!shipment) {
      this.logger.warn(`No SMS sent: shipment not found | orderId: ${orderId} | shipmentId: ${shipmentId}`, CONTEXT);
      return;
    }
    const { order } = shipment;
    const addressPhone = (order.shippingAddressSnapshot as { phone?: unknown } | null)?.phone;
    const to = shipmentSmsRecipient({
      verifiedPhone: order.user ? verifiedPhoneOf(order.user) : order.guestPhone,
      addressPhone: typeof addressPhone === 'string' ? addressPhone : null,
      contactPhone: order.contactPhone,
    });
    if (!to) this.logger.warn(`No SMS sent: no Ghana phone for the order | orderId: ${orderId}`, CONTEXT);
    const sms = {
      dedupeKey: `${jobId}:${NotificationChannel.SMS}`,
      userId: order.userId,
      channel: NotificationChannel.SMS,
      to,
      ...(order.userId === null && { ref: { type: 'Order' as const, id: orderId } }),
    };
    if (status === ShipmentStatus.DELIVERED || status === ShipmentStatus.FAILED_DELIVERY) {
      const delivered = order.fulfillmentType === FulfillmentType.PICKUP ? 'shipment.collected' : 'shipment.delivered';
      await this.dispatcher.deliver({
        ...sms,
        template: status === ShipmentStatus.DELIVERED ? delivered : 'shipment.delivery_failed',
        data: { orderNumber: order.orderNumber },
      });
      return;
    }
    // P5-C.2: a rider's shipment still out for delivery carries its delivery code in the same text.
    const codeFor = to ? deliveryCodeDispatch(shipment) : null;
    await this.dispatcher.deliver({
      ...sms,
      template: 'shipment.out_for_delivery',
      data: {
        orderNumber: order.orderNumber,
        carrier: shipment.carrier,
        trackingNumber: shipment.trackingNumber,
        deliveryCode: codeFor ? await this.deliveryCodes.issue(shipmentId, codeFor) : null,
      },
    });
  }

  /**
   * The abandoned-cart reminder (marketing, P6-G.2): the cart as it is now, by email and to a verified phone by SMS.
   * The dispatcher checks consent for each channel when sending, so a withdrawal since the reminder was recorded wins.
   */
  private async sendAbandonedCartReminder(userId: string, jobId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        email: true,
        isActive: true,
        phoneNumber: true,
        phoneVerifiedAt: true,
        phoneVerifiedNumber: true,
        cart: {
          select: {
            items: {
              select: {
                quantity: true,
                variant: { select: { optionValues: true, product: { select: { name: true } } } },
              },
              orderBy: { createdAt: 'asc' },
            },
          },
        },
      },
    });
    const items = user?.cart?.items ?? [];
    if (!user?.isActive || items.length === 0) {
      this.logger.log(`No abandoned-cart reminder sent: account inactive or cart emptied | userId: ${userId}`, CONTEXT);
      return;
    }
    const data: TemplateData['cart.abandoned'] = {
      items: items.map((item) => ({
        productName: item.variant.product.name,
        variantLabel: variantLabel(item.variant.optionValues),
        quantity: item.quantity,
      })),
      cartUrl: this.marketingLinks.cartUrl(),
      unsubscribeUrl: this.marketingLinks.unsubscribeUrl(userId),
    };
    await this.dispatcher.deliver({
      dedupeKey: `${jobId}:${NotificationChannel.EMAIL}`,
      userId,
      template: 'cart.abandoned',
      data,
      channel: NotificationChannel.EMAIL,
      to: user.email,
      idempotencyKey: jobId,
    });
    await this.dispatcher.deliver({
      dedupeKey: `${jobId}:${NotificationChannel.SMS}`,
      userId,
      template: 'cart.abandoned',
      data,
      channel: NotificationChannel.SMS,
      to: verifiedPhoneOf(user),
    });
  }

  /**
   * Emails the order's customer (a guest at the contact email, if given); the row is keyed on the job, so the event
   * running again sends nothing more.
   */
  private async emailOrder<K extends TemplateKey>(
    order: OrderRecipient,
    jobId: string,
    template: K,
    data: TemplateData[K],
  ): Promise<void> {
    await this.dispatcher.deliver({
      dedupeKey: `${jobId}:${NotificationChannel.EMAIL}`,
      userId: order.userId,
      template,
      data,
      channel: NotificationChannel.EMAIL,
      to: order.user?.email ?? order.contactEmail,
      idempotencyKey: jobId,
      ...(order.userId === null && { ref: { type: 'Order' as const, id: order.id } }),
    });
  }

  /** Texts a guest order's verified phone (accounts get the in-app entry instead); nothing for an account's order. */
  private async smsGuestOrder<K extends TemplateKey>(
    order: OrderRecipient,
    jobId: string,
    template: K,
    data: TemplateData[K],
  ): Promise<void> {
    if (order.userId !== null) return;
    await this.dispatcher.deliver({
      dedupeKey: `${jobId}:${NotificationChannel.SMS}`,
      userId: null,
      template,
      data,
      channel: NotificationChannel.SMS,
      to: order.guestPhone,
      ref: { type: 'Order', id: order.id },
    });
  }

  /** The customer's in-app feed entry for the same event (P6-N.4), linking to the order; guests have no feed. */
  private async inAppOrder<K extends TemplateKey>(
    order: { id: string; userId: string | null },
    jobId: string,
    template: K,
    data: TemplateData[K],
  ): Promise<void> {
    if (order.userId === null) return;
    await this.dispatcher.deliver({
      dedupeKey: `${jobId}:${NotificationChannel.IN_APP}`,
      userId: order.userId,
      template,
      data,
      channel: NotificationChannel.IN_APP,
      to: null,
      ref: { type: 'Order', id: order.id },
    });
  }

  private async emailDirect<K extends TemplateKey>(
    job: DirectNotificationRef & { to: string },
    jobId: string,
    template: K,
    data: TemplateData[K],
  ): Promise<void> {
    const userId = job.userId ?? (await this.userIdByEmail(job.to));
    if (!userId) {
      this.logger.warn(`No email sent: no account for the address | job: ${template} | jobId: ${jobId}`, CONTEXT);
      return;
    }
    await this.dispatcher.deliver({
      dedupeKey: job.dedupeKey ?? `${jobId}:${NotificationChannel.EMAIL}`,
      userId,
      template,
      data,
      channel: NotificationChannel.EMAIL,
      to: job.to,
      idempotencyKey: jobId,
    });
  }

  // Jobs queued before P6-N.1 name only the address; the account's current or pending address finds it.
  private async userIdByEmail(email: string): Promise<string | null> {
    const user = await this.prisma.user.findFirst({
      where: { OR: [{ email }, { pendingEmail: email }] },
      select: { id: true },
    });
    return user?.id ?? null;
  }

  // Jobs queued before P6-N.1 name only the phone; the account verifying it holds it as its phone number.
  private async userIdByPhone(phone: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({ where: { phoneNumber: phone }, select: { id: true } });
    return user?.id ?? null;
  }

  private async userIdByOrderNumber(orderNumber: number): Promise<string | null> {
    const order = await this.prisma.order.findUnique({ where: { orderNumber }, select: { userId: true } });
    return order?.userId ?? null;
  }

  // An order hard-deleted since the event (only test cleanups do that) has nobody to notify; retrying cannot help.
  private async findOrder(orderId: string, jobName: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        orderNumber: true,
        userId: true,
        currency: true,
        grandTotal: true,
        shippingTotal: true,
        discountTotal: true,
        paymentMethod: true,
        fulfillmentType: true,
        contactEmail: true,
        guestPhone: true,
        user: { select: { email: true } },
        items: { select: { productName: true, quantity: true, lineTotal: true }, orderBy: { createdAt: 'asc' } },
      },
    });
    if (!order) this.logger.warn(`No email sent: order not found | job: ${jobName} | orderId: ${orderId}`, CONTEXT);
    return order;
  }

  // Refunds are never deleted; only test cleanups truncate the ledger under a queued event.
  /**
   * Emails every active staff member who can send refunds (Owner, or a role with order.refund) about a refund the
   * system recorded PENDING. Nothing once it left PENDING (someone sent it before the job ran); one row per recipient,
   * so a retried job emails nobody twice.
   */
  private async announceRefundAwaiting(refundId: string, jobId: string): Promise<void> {
    const refund = await this.prisma.refund.findUnique({
      where: { id: refundId },
      select: {
        status: true,
        amount: true,
        currency: true,
        reason: true,
        attempt: { select: { intent: { select: { order: { select: { orderNumber: true } } } } } },
      },
    });
    if (refund?.status !== RefundStatus.PENDING) {
      this.logger.log(`No staff alert sent: refund gone or no longer pending | refundId: ${refundId}`, CONTEXT);
      return;
    }
    const recipients = await this.prisma.user.findMany({
      where: {
        isActive: true,
        storeMemberships: {
          some: { role: { OR: [{ key: OWNER_ROLE_KEY }, { permissions: { has: REFUND_SENDERS_PERMISSION } }] } },
        },
      },
      select: { id: true, email: true },
      orderBy: { id: 'asc' },
    });
    if (recipients.length === 0) {
      this.logger.warn(`No staff alert sent: nobody can send refunds | refundId: ${refundId}`, CONTEXT);
      return;
    }
    const data: TemplateData['staff.refund_awaiting'] = {
      orderNumber: refund.attempt.intent.order.orderNumber,
      refundId,
      amount: refund.amount.toFixed(2),
      currency: refund.currency,
      reasonLabel: REFUND_REASON_LABELS[refund.reason],
    };
    for (const recipient of recipients) {
      await this.dispatcher.deliver({
        dedupeKey: `${jobId}:${recipient.id}:${NotificationChannel.EMAIL}`,
        userId: recipient.id,
        template: 'staff.refund_awaiting',
        data,
        channel: NotificationChannel.EMAIL,
        to: recipient.email,
        idempotencyKey: `${jobId}:${recipient.id}`,
      });
    }
  }

  private async findRefund(refundId: string, jobName: string) {
    const refund = await this.prisma.refund.findUnique({
      where: { id: refundId },
      select: {
        amount: true,
        currency: true,
        reason: true,
        shippingAmount: true,
        attempt: { select: { reviewReason: true } },
        lines: { select: { quantity: true, orderItem: { select: { productName: true } } }, orderBy: { id: 'asc' } },
      },
    });
    if (!refund) this.logger.warn(`No email sent: refund not found | job: ${jobName} | refundId: ${refundId}`, CONTEXT);
    return refund;
  }
}
