import { Injectable } from '@nestjs/common';
import { Prisma, RefundStatus } from '../../generated/prisma/client';
import { AllocatedShipment, OrderLineQuantity } from '../shipment-allocation';

type Tx = Prisma.TransactionClient;

/** An order's lines and its shipments with their items: what allocation and completion are decided on. */
export interface OrderAllocation {
  lines: OrderLineQuantity[];
  shipments: (AllocatedShipment & { id: string })[];
}

/** Which refunds count: those that have not failed (units not to ship), or only processed ones (units paid back). */
export type RefundedUnitsScope = 'NOT_FAILED' | 'PROCESSED';

/** Reads of an order's allocation (P5-B.1), on the caller's transaction. */
@Injectable()
export class OrderAllocationRepository {
  async findAllocation(tx: Tx, orderId: string): Promise<OrderAllocation> {
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        items: { select: { id: true, quantity: true }, orderBy: { id: 'asc' } },
        shipments: {
          select: { id: true, status: true, items: { select: { orderItemId: true, quantity: true } } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
    return { lines: order.items, shipments: order.shipments };
  }

  /**
   * Units of each of the order's lines refunded outside returns. A return's refund pays back units that were
   * delivered and came back, so it never stands for a unit that was not shipped.
   */
  async refundedUnits(tx: Tx, orderId: string, scope: RefundedUnitsScope): Promise<Map<string, number>> {
    const status = scope === 'PROCESSED' ? RefundStatus.PROCESSED : { not: RefundStatus.FAILED };
    const rows = await tx.refundLine.groupBy({
      by: ['orderItemId'],
      where: { orderItem: { orderId }, refund: { status, returnRequestId: null } },
      _sum: { quantity: true },
    });
    return new Map(rows.map((row) => [row.orderItemId, row._sum.quantity ?? 0]));
  }
}
