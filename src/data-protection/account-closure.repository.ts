import { Injectable } from '@nestjs/common';
import {
  ConsentAction,
  ConsentSource,
  NotificationCategory,
  NotificationChannel,
  Prisma,
  User,
} from '../generated/prisma/client';
import {
  ANONYMISED_ADDRESS,
  anonymisedUser,
  ClosureFacts,
  OPEN_ORDER_STATUSES,
  OPEN_REFUND_STATUSES,
  OPEN_RETURN_STATUSES,
} from './account-closure-rules';

type Tx = Prisma.TransactionClient;

@Injectable()
export class AccountClosureRepository {
  /** Locks the user row, so a closure, an order placement's account reads and preference changes queue behind it. */
  async lockUser(tx: Tx, userId: string): Promise<User | null> {
    await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    return tx.user.findUnique({ where: { id: userId } });
  }

  async facts(tx: Tx, user: User): Promise<ClosureFacts> {
    const [memberships, openOrders, openReturns, openRefunds] = await Promise.all([
      tx.storeMembership.count({ where: { userId: user.id } }),
      tx.order.count({ where: { userId: user.id, status: { in: OPEN_ORDER_STATUSES } } }),
      tx.returnRequest.count({ where: { userId: user.id, status: { in: OPEN_RETURN_STATUSES } } }),
      tx.refund.count({
        where: { status: { in: OPEN_REFUND_STATUSES }, attempt: { intent: { order: { userId: user.id } } } },
      }),
    ]);
    return { closed: user.closedAt !== null, isStaff: memberships > 0, openOrders, openReturns, openRefunds };
  }

  /**
   * Clears the account's personal data, its support conversations and everything it only needed for shopping. Orders,
   * payments, refunds, returns, reviews and questions stay (orders carry their own address snapshot); the loyalty
   * points are forfeited by the caller through the ledger.
   */
  async anonymise(tx: Tx, userId: string, closedAt: Date, actorId: string | null): Promise<User> {
    const user = await tx.user.update({ where: { id: userId }, data: anonymisedUser(userId, closedAt) });
    await tx.refreshToken.deleteMany({ where: { userId } });
    await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
    await tx.authProvider.deleteMany({ where: { userId } });
    await tx.address.deleteMany({ where: { userId, Order: { none: {} } } });
    await tx.address.updateMany({ where: { userId }, data: ANONYMISED_ADDRESS });
    await tx.cart.deleteMany({ where: { userId } });
    await tx.savedCartItem.deleteMany({ where: { userId } });
    await tx.wishList.deleteMany({ where: { userId } });
    await tx.recentlyViewedProduct.deleteMany({ where: { userId } });
    await tx.abandonedCartReminder.deleteMany({ where: { userId } });
    await tx.customerGroupMember.deleteMany({ where: { userId } });
    // Conversations are free text the customer wrote; their messages go with them (cascade).
    await tx.supportThread.deleteMany({ where: { customerId: userId } });
    await tx.notification.deleteMany({ where: { userId, channel: NotificationChannel.IN_APP } });
    await this.withdrawMarketingConsent(tx, userId, actorId);
    return user;
  }

  private async withdrawMarketingConsent(tx: Tx, userId: string, actorId: string | null): Promise<void> {
    const granted = await tx.notificationPreference.findMany({
      where: { userId, category: NotificationCategory.MARKETING, enabled: true },
    });
    for (const { category, channel } of granted) {
      await tx.notificationPreference.update({
        where: { userId_category_channel: { userId, category, channel } },
        data: { enabled: false },
      });
      await tx.consentEvent.create({
        data: {
          userId,
          category,
          channel,
          action: ConsentAction.WITHDRAWN,
          source: ConsentSource.ACCOUNT_CLOSED,
          actorId,
        },
      });
    }
  }
}
