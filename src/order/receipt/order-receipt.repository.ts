import { Injectable } from '@nestjs/common';
import { PaymentStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ReceiptFacts } from './order-receipt';

/** Reads what a receipt shows (P10-W.1). */
@Injectable()
export class OrderReceiptRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The order's snapshot, the store and its accepted payment (the CAPTURED attempt not under review, with its cash
   * collection for cash), or null when the order is not paid. The cashier is read only when `withCashier`.
   */
  async findFacts(orderId: string, withCashier: boolean): Promise<ReceiptFacts | null> {
    const [order, store] = await Promise.all([
      this.prisma.order.findUnique({
        where: { id: orderId },
        include: {
          items: { include: { taxLines: { orderBy: { name: 'asc' } } }, orderBy: { id: 'asc' } },
          adjustments: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
          placedBy: withCashier ? { select: { name: true } } : false,
          paymentIntent: {
            select: {
              attempts: {
                where: { status: PaymentStatus.CAPTURED, reviewReason: null, deleted: false },
                include: { cashCollection: { select: { collectedAt: true, amountTendered: true } } },
                orderBy: { createdAt: 'asc' },
                take: 1,
              },
            },
          },
        },
      }),
      this.prisma.store.findFirstOrThrow(),
    ]);
    const attempt = order?.paymentIntent?.attempts[0];
    if (!order || !attempt) return null;
    return {
      order,
      items: order.items,
      adjustments: order.adjustments,
      store,
      payment: {
        provider: attempt.provider,
        channel: attempt.channel,
        reference: attempt.reference,
        paidAt: attempt.cashCollection?.collectedAt ?? attempt.updatedAt,
        amountTendered: attempt.cashCollection?.amountTendered ?? null,
      },
      cashierName: order.placedBy?.name ?? null,
    };
  }
}
