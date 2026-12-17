import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Redis } from 'ioredis';
import { PrismaService } from '../prisma/prisma.service';
import { LoggerService } from '../commons/logger.service';
import { AuditService } from '../commons/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { REDIS_CLIENT } from '../redis/redis.module';
import { guestLinkRequestHonoured, NOT_A_GUEST_ORDER } from './guest-checkout-rules';

const CONTEXT = 'GuestOrderLinks';
const DAY_SECONDS = 24 * 60 * 60;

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
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  /**
   * Texts the link when the pair matches a guest order and its daily limit allows. Returns at once, before the
   * lookup is acted on, so neither the answer nor its timing tells whether the order exists or the phone matched.
   */
  requestLink(orderNumber: number, phone: string): void {
    this.sendIfHonoured(orderNumber, phone).catch((error: unknown) => {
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

  private async sendIfHonoured(orderNumber: number, phone: string): Promise<void> {
    const order = await this.prisma.order.findUnique({
      where: { orderNumber },
      select: { id: true, userId: true, guestPhone: true, deleted: true },
    });
    // Counted when asked, atomically: the worker writes the SMS row later, so counting rows let quick repeats through.
    const linksRequestedToday = guestLinkRequestHonoured(order, phone, 0)
      ? (await this.countRequest(order!.id)) - 1
      : 0;
    if (!guestLinkRequestHonoured(order, phone, linksRequestedToday)) {
      this.logger.log(`Guest order link request not honoured | orderNumber: ${orderNumber}`, CONTEXT);
      return;
    }
    await this.notifications.queueGuestOrderLinkSms(order!.id);
    this.logger.log(`Guest order link re-sent | orderId: ${order!.id}`, CONTEXT);
  }

  /** This request's number within the order's day (a fixed window from its first request). */
  private async countRequest(orderId: string): Promise<number> {
    const key = `guest-order-link:v1:${orderId}`;
    const results = await this.redis.multi().incr(key).expire(key, DAY_SECONDS, 'NX').exec();
    const [error, count] = results![0];
    if (error) throw error;
    return count as number;
  }
}
