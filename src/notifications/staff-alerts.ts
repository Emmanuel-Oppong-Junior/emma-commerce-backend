import { Injectable } from '@nestjs/common';
import { NotificationChannel, Prisma, ShipmentStatus } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { LoggerService } from '../commons/logger.service';
import { OWNER_ROLE_KEY, Permission } from '../iam/authorization/permissions';
import { DomainEventJobData } from '../outbox/domain-events';
import { NotificationDispatcher } from './notification-dispatcher';
import { NotificationRef } from './notifications.repository';
import { TemplateData, TemplateKey } from './templates/templates';

/** Who is alerted about disputes and cash shortfalls (P10-K.3): Owner and Manager by default. */
export const PAYMENT_ALERTS_PERMISSION: Permission = 'payment.alerts';
/** Who is told about failed deliveries (P11-O.2): whoever fulfils orders. */
export const DELIVERY_ALERTS_PERMISSION: Permission = 'order.fulfil';
/** Who is told that background jobs failed (P11-A.2): whoever may retry them. */
export const JOB_ALERTS_PERMISSION: Permission = 'jobs.manage';
const CONTEXT = 'StaffAlerts';

/**
 * Alerts for staff: a dispute opened and a rider's cash remittance short (P10-K.3) to those holding payment.alerts, a
 * failed delivery (P11-O.2) to those holding order.fulfil, failed background jobs (P11-A.2) to those holding jobs.manage. Each active recipient gets an email and a feed entry, keyed on the event job and the recipient, so a job that runs
 * again sends nothing more. Logs carry ids only.
 */
@Injectable()
export class StaffAlerts {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatcher: NotificationDispatcher,
    private readonly logger: LoggerService,
  ) {}

  async disputeOpened({ payload }: DomainEventJobData<'payment.dispute_opened.v1'>, jobId: string): Promise<void> {
    const dispute = await this.prisma.dispute.findUnique({
      where: { id: payload.disputeId },
      select: {
        amount: true,
        currency: true,
        reason: true,
        evidenceDueAt: true,
        order: { select: { orderNumber: true } },
      },
    });
    if (!dispute) {
      this.logger.warn(`No dispute alert: dispute not found | disputeId: ${payload.disputeId}`, CONTEXT);
      return;
    }
    await this.alert(
      jobId,
      'staff.dispute_opened',
      { type: 'Dispute', id: payload.disputeId },
      {
        orderNumber: dispute.order.orderNumber,
        amount: dispute.amount.toFixed(2),
        currency: dispute.currency,
        reason: dispute.reason,
        evidenceDueOn: dispute.evidenceDueAt?.toISOString() ?? null,
      },
    );
  }

  /** Only a shortfall is an alert; cash handed in over the collections is logged (ids only). */
  async remittanceDiscrepancy(
    { payload }: DomainEventJobData<'cod.remittance_discrepancy.v1'>,
    jobId: string,
  ): Promise<void> {
    if (payload.kind !== 'SHORT') {
      this.logger.warn(
        `COD remittance over | remittanceId: ${payload.remittanceId} | riderId: ${payload.riderId}`,
        CONTEXT,
      );
      return;
    }
    const remittance = await this.prisma.cashRemittance.findUnique({
      where: { id: payload.remittanceId },
      select: { discrepancy: true, currency: true, receivedAt: true, rider: { select: { name: true } } },
    });
    if (!remittance) {
      this.logger.warn(`No shortfall alert: remittance not found | remittanceId: ${payload.remittanceId}`, CONTEXT);
      return;
    }
    await this.alert(
      jobId,
      'staff.remittance_short',
      { type: 'CashRemittance', id: payload.remittanceId },
      {
        riderName: remittance.rider.name ?? 'A rider',
        shortBy: remittance.discrepancy.abs().toFixed(2),
        currency: remittance.currency,
        receivedOn: remittance.receivedAt.toISOString(),
      },
    );
  }

  /** A failed delivery attempt, with the reason and rider of its latest FAILED_DELIVERY step. */
  async deliveryFailed(
    { orderId, shipmentId }: DomainEventJobData<'shipment.status_changed.v1'>['payload'],
    jobId: string,
  ): Promise<void> {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: {
        order: { select: { orderNumber: true } },
        rider: { select: { name: true } },
        events: {
          where: { to: ShipmentStatus.FAILED_DELIVERY },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { reason: true },
        },
      },
    });
    if (!shipment) {
      this.logger.warn(`No failed-delivery alert: shipment not found | orderId: ${orderId}`, CONTEXT);
      return;
    }
    await this.alert(
      jobId,
      'staff.delivery_failed',
      { type: 'Order', id: orderId },
      {
        orderNumber: shipment.order.orderNumber,
        reason: shipment.events[0]?.reason ?? null,
        riderName: shipment.rider?.name ?? null,
      },
      DELIVERY_ALERTS_PERMISSION,
    );
  }

  /** A job that spent its attempts (P11-A.2); `alertId` keys the alert, so the same alert is never sent twice. */
  async jobsFailed(data: TemplateData['staff.jobs_failed'], alertId: string): Promise<void> {
    await this.alert(alertId, 'staff.jobs_failed', undefined, data, JOB_ALERTS_PERMISSION);
  }

  private async alert<K extends TemplateKey>(
    jobId: string,
    template: K,
    ref: NotificationRef | undefined,
    data: TemplateData[K],
    permission: Permission = PAYMENT_ALERTS_PERMISSION,
  ): Promise<void> {
    const recipients = await this.recipients(permission);
    if (recipients.length === 0) {
      this.logger.warn(`No staff alert sent: nobody holds ${permission} | jobId: ${jobId}`, CONTEXT);
      return;
    }
    for (const recipient of recipients) {
      await this.dispatcher.deliver({
        dedupeKey: `${jobId}:${recipient.id}:${NotificationChannel.EMAIL}`,
        userId: recipient.id,
        template,
        data,
        channel: NotificationChannel.EMAIL,
        to: recipient.email,
        idempotencyKey: `${jobId}:${recipient.id}`,
        ref,
      });
      await this.dispatcher.deliver({
        dedupeKey: `${jobId}:${recipient.id}:${NotificationChannel.IN_APP}`,
        userId: recipient.id,
        template,
        data,
        channel: NotificationChannel.IN_APP,
        to: null,
        ref,
      });
    }
  }

  /** Active users whose staff role holds `permission` (the Owner holds every permission). */
  private recipients(permission: Permission): Promise<{ id: string; email: string }[]> {
    const holdsAlerts: Prisma.StaffRoleWhereInput = {
      OR: [{ key: OWNER_ROLE_KEY }, { permissions: { has: permission } }],
    };
    return this.prisma.user.findMany({
      where: { isActive: true, storeMemberships: { some: { role: holdsAlerts } } },
      select: { id: true, email: true },
      orderBy: { id: 'asc' },
    });
  }
}
