import { Injectable } from '@nestjs/common';
import { OrderStatus, PaymentMethod, Prisma } from '../../generated/prisma/client';
import { AuditService } from '../../commons/audit.service';
import { StockLedgerService } from '../../inventory/stock-ledger.service';
import { LoyaltyLedger } from '../../loyalty/loyalty-ledger.service';
import { OutboxService } from '../../outbox/outbox.service';
import { transitionOrder } from '../order-transition';
import { isOrderDelivered } from '../shipment-allocation';
import { OrderAllocationRepository } from './order-allocation.repository';

type Tx = Prisma.TransactionClient;

/**
 * Completes an online order in fulfilment once its shipments hold every unit delivered or refunded, wherever that
 * last happened: a shipment's final step, a shipment cancelled, or a refund processed (UAT-078). Its own module so the
 * refunds (which OrderModule imports) can call it too.
 */
@Injectable()
export class OrderCompletion {
  constructor(
    private readonly allocation: OrderAllocationRepository,
    private readonly auditService: AuditService,
    private readonly stockLedger: StockLedgerService,
    private readonly loyalty: LoyaltyLedger,
    private readonly outbox: OutboxService,
  ) {}

  /**
   * On the caller's transaction, with the order row locked here: moves the order IN_FULFILMENT -> COMPLETED (audited,
   * `order.status_changed.v2`), earns its loyalty points and puts back on hand the units it consumed that never left
   * the shop (refunded instead of shipped). Nothing for a cash-on-delivery order, which completes when its cash is
   * recorded. Returns whether it completed.
   */
  async completeIfDelivered(tx: Tx, orderId: string, context: { actorId?: string; reason?: string } = {}) {
    const [order] = await tx.$queryRaw<{ status: OrderStatus; paymentMethod: PaymentMethod }[]>`
      SELECT "status", "paymentMethod" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`;
    if (order?.paymentMethod !== PaymentMethod.ONLINE || order.status !== OrderStatus.IN_FULFILMENT) return false;
    const { lines, shipments } = await this.allocation.findAllocation(tx, orderId);
    const refunded = await this.allocation.refundedUnits(tx, orderId, 'PROCESSED');
    if (!isOrderDelivered(lines, shipments, refunded)) return false;

    const left = await transitionOrder(tx, orderId, OrderStatus.COMPLETED, [OrderStatus.IN_FULFILMENT], context);
    if (left === null) return false;
    await this.auditService.log(
      {
        entity: 'Order',
        entityId: orderId,
        action: 'STATUS_CHANGE',
        userId: context.actorId,
        details: {
          from: OrderStatus.IN_FULFILMENT,
          to: OrderStatus.COMPLETED,
          ...(context.reason && { reason: context.reason }),
        },
      },
      tx,
    );
    await this.loyalty.settleOrder(tx, orderId, new Date(), true);
    await this.stockLedger.restockUndispatched(tx, orderId, {
      actorId: context.actorId,
      note: 'Refunded units that never left the shop',
    });
    await this.outbox.record(tx, {
      type: 'order.status_changed.v2',
      aggregateId: orderId,
      payload: { orderId, from: OrderStatus.IN_FULFILMENT, to: OrderStatus.COMPLETED },
    });
    return true;
  }
}
