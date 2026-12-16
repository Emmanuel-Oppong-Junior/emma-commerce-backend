import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LoggerService } from '../commons/logger.service';
import { NotificationChannel } from '../generated/prisma/client';
import { NotificationDispatcher } from './notification-dispatcher';
import { NotificationsService } from './notifications.service';
import { formatOpeningHours } from '../pickup-locations/opening-hours';
import { normaliseGhanaPhone } from '../commons/phone/ghana-phone';
import { ReadyForPickupNotice } from './templates/templates';

const CONTEXT = 'ReadyForPickupNotifier';

/**
 * Tells the customer their pickup order is ready (P5-E.1): an email to the account and an SMS to the order's contact
 * phone, with the pickup point, its opening hours and the order number. The SMS is its own job keyed by the event's
 * job id, so a retry of this job (after the email went out) queues it once; both sends are idempotent per job id. A
 * guest order (P6-G.1) is emailed at its contact email, when it has one, and gets no in-app entry.
 */
@Injectable()
export class ReadyForPickupNotifier {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatcher: NotificationDispatcher,
    private readonly notifications: NotificationsService,
    private readonly logger: LoggerService,
  ) {}

  async notify(orderId: string, idempotencyKey: string): Promise<void> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        userId: true,
        orderNumber: true,
        contactPhone: true,
        contactEmail: true,
        user: { select: { email: true } },
        pickupLocation: { include: { openingHours: true } },
      },
    });
    // An order hard-deleted since the event (only test cleanups do that) has nobody to notify; retrying cannot help.
    if (!order?.pickupLocation) {
      this.logger.warn(`No pickup notice sent: pickup order not found | orderId: ${orderId}`, CONTEXT);
      return;
    }
    const location = order.pickupLocation;
    const notice: ReadyForPickupNotice = {
      orderNumber: order.orderNumber,
      pickupName: location.name,
      address: `${location.address}, ${location.city}`,
      hours: formatOpeningHours(location.openingHours),
      contactPhone: location.contactPhone,
      instructions: location.instructions,
    };
    const ref = { type: 'Order' as const, id: order.id };
    await this.dispatcher.deliver({
      dedupeKey: `${idempotencyKey}:${NotificationChannel.EMAIL}`,
      userId: order.userId,
      template: 'shipment.ready_for_pickup',
      data: notice,
      channel: NotificationChannel.EMAIL,
      to: order.user?.email ?? order.contactEmail,
      idempotencyKey,
      ...(order.userId === null && { ref }),
    });
    if (order.userId !== null) {
      await this.dispatcher.deliver({
        dedupeKey: `${idempotencyKey}:${NotificationChannel.IN_APP}`,
        userId: order.userId,
        template: 'shipment.ready_for_pickup',
        data: notice,
        channel: NotificationChannel.IN_APP,
        to: null,
        ref,
      });
    }
    const to = order.contactPhone && normaliseGhanaPhone(order.contactPhone);
    if (!to) {
      this.logger.warn(`No pickup SMS sent: the contact phone is not a Ghana number | orderId: ${orderId}`, CONTEXT);
      return;
    }
    await this.notifications.queueReadyForPickupSms(`${idempotencyKey}-sms`, {
      to,
      notice,
      ...(order.userId === null ? { guestOrderId: order.id } : { userId: order.userId }),
    });
  }
}
