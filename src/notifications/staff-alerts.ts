import { Injectable } from '@nestjs/common';
import { NotificationChannel, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { LoggerService } from '../commons/logger.service';
import { OWNER_ROLE_KEY, Permission } from '../iam/authorization/permissions';
import { DomainEventJobData } from '../outbox/domain-events';
import { NotificationDispatcher } from './notification-dispatcher';
import { NotificationRef } from './notifications.repository';
import { TemplateData, TemplateKey } from './templates/templates';

/** Who is alerted about disputes and cash shortfalls (P10-K.3): Owner and Manager by default. */
export const PAYMENT_ALERTS_PERMISSION: Permission = 'payment.alerts';
const CONTEXT = 'StaffAlerts';

/**
 * Payment alerts for staff (P10-K.3): a dispute opened, a rider's cash remittance short. Each active staff member
 * holding payment.alerts gets an email and a feed entry, keyed on the event job and the recipient, so a job that runs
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

  private async alert<K extends TemplateKey>(
    jobId: string,
    template: K,
    ref: NotificationRef,
    data: TemplateData[K],
  ): Promise<void> {
    const recipients = await this.recipients();
    if (recipients.length === 0) {
      this.logger.warn(`No staff alert sent: nobody holds ${PAYMENT_ALERTS_PERMISSION} | jobId: ${jobId}`, CONTEXT);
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

  /** Active users whose staff role holds payment.alerts (the Owner holds every permission). */
  private recipients(): Promise<{ id: string; email: string }[]> {
    const holdsAlerts: Prisma.StaffRoleWhereInput = {
      OR: [{ key: OWNER_ROLE_KEY }, { permissions: { has: PAYMENT_ALERTS_PERMISSION } }],
    };
    return this.prisma.user.findMany({
      where: { isActive: true, storeMemberships: { some: { role: holdsAlerts } } },
      select: { id: true, email: true },
      orderBy: { id: 'asc' },
    });
  }
}
