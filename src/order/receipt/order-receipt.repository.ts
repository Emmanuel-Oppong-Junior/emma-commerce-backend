import { Injectable } from '@nestjs/common';
import { PaymentMethod, PaymentStatus, SerialUnitStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreditNoteFacts } from './credit-note';
import { ReceiptFacts } from './order-receipt';

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** The selling shop's address from the order's pickup point snapshot. */
function shopOf(snapshot: unknown): ReceiptFacts['shop'] {
  if (snapshot === null || typeof snapshot !== 'object') return null;
  const shop = snapshot as Record<string, unknown>;
  return { address: text(shop.address), city: text(shop.city), region: text(shop.region) };
}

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
          items: {
            include: {
              taxLines: { orderBy: { name: 'asc' } },
              serialUnits: {
                where: { status: SerialUnitStatus.SOLD },
                select: { serial: true, warrantyEndsAt: true },
                orderBy: { serial: 'asc' },
              },
            },
            orderBy: { id: 'asc' },
          },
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
      items: order.items.map(({ serialUnits, ...item }) => ({ ...item, serials: serialUnits })),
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
      shop: order.paymentMethod === PaymentMethod.IN_STORE ? shopOf(order.pickupLocationSnapshot) : null,
    };
  }

  /** The credit notes of the order's processed refunds (P11-O.1), lowest number first. */
  async findCreditNoteFacts(orderId: string): Promise<CreditNoteFacts[]> {
    const refunds = await this.prisma.refund.findMany({
      where: { attempt: { intent: { orderId } }, creditNoteNumber: { not: null } },
      include: {
        lines: { include: { orderItem: { select: { productName: true, sku: true } } }, orderBy: { id: 'asc' } },
      },
      orderBy: { creditNoteNumber: 'asc' },
    });
    if (refunds.length === 0) return [];
    const [order, store] = await Promise.all([
      this.prisma.order.findUniqueOrThrow({ where: { id: orderId } }),
      this.prisma.store.findFirstOrThrow(),
    ]);
    const shop = order.paymentMethod === PaymentMethod.IN_STORE ? shopOf(order.pickupLocationSnapshot) : null;
    return refunds.map((refund) => ({
      order,
      store,
      shop,
      refund: {
        ...refund,
        creditNoteNumber: refund.creditNoteNumber!,
        creditNoteIssuedAt: refund.creditNoteIssuedAt!,
        lines: refund.lines.map((line) => ({
          productName: line.orderItem.productName,
          sku: line.orderItem.sku,
          quantity: line.quantity,
          amount: line.amount,
        })),
      },
    }));
  }
}
