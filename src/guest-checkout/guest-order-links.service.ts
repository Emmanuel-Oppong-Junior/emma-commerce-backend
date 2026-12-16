import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { NotificationChannel } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { LoggerService } from '../commons/logger.service';
import { AuditService } from '../commons/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TemplateKey } from '../notifications/templates/templates';
import { guestLinkRequestHonoured, NOT_A_GUEST_ORDER } from './guest-checkout-rules';

const CONTEXT = 'GuestOrderLinks';
const GUEST_ORDER_LINK_TEMPLATE: TemplateKey = 'order.guest_link';
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Re-sends a guest order's access link (UAT-013) by SMS to the order's verified phone, the only place it ever goes:
 * at the guest's request (order number + phone; answered alike whether or not they match) or by staff.
 */
@Injectable()
export class GuestOrderLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Texts the link when the pair matches a guest order and its daily limit allows. Returns at once, before the
   * lookup is acted on, so neither the answer nor its timing tells whether the order exists or the phone matched.
   */
  requestLink(orderNumber: number, phone: string, now = new Date()): void {
    this.sendIfHonoured(orderNumber, phone, now).catch((error: unknown) => {
      this.logger.error(
        `Guest order link not sent | orderNumber: ${orderNumber}`,
        error instanceof Error ? error.message : String(error),
        CONTEXT,
      );
    });
  }

  /** Staff resend (audited): NOT_FOUND for an unknown order, BAD_REQUEST NOT_A_GUEST_ORDER for an account's order. */
  async resendLink(orderId: string, actorId: string): Promise<void> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, userId: true, guestPhone: true, deleted: true },
    });
    if (!order || order.deleted) throw new NotFoundException(`Order "${orderId}" not found`);
    if (order.userId !== null || order.guestPhone === null) {
      throw new BadRequestException({
        message: 'Only a guest order not attached to an account has an access link; the customer signs in instead',
        extensions: { reason: NOT_A_GUEST_ORDER },
      });
    }
    await this.notifications.queueGuestOrderLinkSms(order.id);
    await this.audit.log({ entity: 'Order', entityId: order.id, action: 'GUEST_LINK_RESENT', userId: actorId });
  }

  private async sendIfHonoured(orderNumber: number, phone: string, now: Date): Promise<void> {
    const order = await this.prisma.order.findUnique({
      where: { orderNumber },
      select: { id: true, userId: true, guestPhone: true, deleted: true },
    });
    const linksSentToday = order
      ? await this.prisma.notification.count({
          where: {
            refType: 'Order',
            refId: order.id,
            templateKey: GUEST_ORDER_LINK_TEMPLATE,
            channel: NotificationChannel.SMS,
            createdAt: { gt: new Date(now.getTime() - DAY_MS) },
          },
        })
      : 0;
    if (!guestLinkRequestHonoured(order, phone, linksSentToday)) {
      this.logger.log(`Guest order link request not honoured | orderNumber: ${orderNumber}`, CONTEXT);
      return;
    }
    await this.notifications.queueGuestOrderLinkSms(order!.id);
    this.logger.log(`Guest order link re-sent | orderId: ${order!.id}`, CONTEXT);
  }
}
