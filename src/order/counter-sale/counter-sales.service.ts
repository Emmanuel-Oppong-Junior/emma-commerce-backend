import { ConflictException, Injectable } from '@nestjs/common';
import { badRequest, conflict, Refusal } from '../../commons/refusals';
import { Order, OrderItem, OrderStatus, Prisma, ShipmentStatus } from '../../generated/prisma/client';
import { AuditService } from '../../commons/audit.service';
import { StockLedgerService } from '../../inventory/stock-ledger.service';
import { SerialUnitsService } from '../../inventory/serials/serial-units.service';
import { LoyaltyLedger } from '../../loyalty/loyalty-ledger.service';
import { OutboxService } from '../../outbox/outbox.service';
import { OrdersRepository } from '../order.repository';
import { OrdersService, quoteChanged } from '../order.service';
import { ShipmentsRepository } from '../shipments.repository';
import {
  CounterPayment,
  counterPayment,
  CounterPaymentMethod,
  CounterSaleBuyer,
  counterSaleBuyerProblem,
  CounterSaleLine,
  counterSaleLinesProblem,
  counterSaleSerialsProblem,
  MOBILE_MONEY_REFERENCE_USED,
} from './counter-sale-rules';
import { CounterSalesRepository } from './counter-sales.repository';
import { placeOrBusy } from '../placement-transaction';

type Tx = Prisma.TransactionClient;
type OrderWithItems = Order & { items: OrderItem[] };

export interface CounterSaleQuoteParams extends Pick<CounterSaleBuyer, 'customerId'> {
  pickupLocationId: string;
  lines: CounterSaleLine[];
  couponCode?: string;
}

export interface RecordCounterSaleParams extends CounterSaleQuoteParams, CounterSaleBuyer {
  quoteHash: string;
  paymentMethod: CounterPaymentMethod;
  amountTendered?: Prisma.Decimal;
  mobileMoneyReference?: string;
  /** Chosen by the client once per sale; a repeat returns the sale it recorded (UAT-090). */
  idempotencyKey?: string;
}

const HANDOVER_REASON = 'Sold at the counter';

function counterSaleKey(cashierId: string, idempotencyKey: string): string {
  return `counter-sale:${cashierId}:${idempotencyKey}`;
}

/**
 * Walk-in sales at the shop counter (P10-W.1, staff with order.counter_sale). The cashier prices the lines for the
 * shop's pickup point (counterSaleQuote: the checkout's engine and quoteHash) and records the sale paid at once in
 * cash or mobile money (recordCounterSale), which in one transaction re-prices it (CONFLICT QUOTE_CHANGED on another
 * hash), places an IN_STORE pickup order, takes the payment, consumes the stock at the shop's location and hands the
 * goods over: the order goes PLACED -> CONFIRMED -> IN_FULFILMENT -> COMPLETED and its one shipment PENDING ->
 * READY_FOR_PICKUP -> DELIVERED, all through the transition tables. Velocity and cash-on-delivery gates do not apply.
 */
@Injectable()
export class CounterSalesService {
  constructor(
    private readonly orders: OrdersService,
    private readonly ordersRepository: OrdersRepository,
    private readonly shipmentsRepository: ShipmentsRepository,
    private readonly repository: CounterSalesRepository,
    private readonly stockLedger: StockLedgerService,
    private readonly serialUnits: SerialUnitsService,
    private readonly loyalty: LoyaltyLedger,
    private readonly outbox: OutboxService,
    private readonly auditService: AuditService,
  ) {}

  /** The priced sale; writes nothing. BAD_REQUEST for bad lines, an inactive pickup point or stock it lacks. */
  async quote(params: CounterSaleQuoteParams) {
    this.assertLines(params.lines);
    const { snapshot } = await this.orders.priceSale(this.pricingOf(params));
    return snapshot;
  }

  /**
   * Records the sale; returns the COMPLETED order. Serial-tracked lines must name one serial per unit and untracked
   * lines none, checked before anything is built (BAD_REQUEST COUNTER_SALE_SERIALS_REQUIRED /
   * COUNTER_SALE_SERIALS_NOT_TRACKED, naming the line and product; a unit not in stock at the shop is CONFLICT
   * SERIAL_NOT_AVAILABLE). Cash must cover
   * the total (CASH_TENDERED_TOO_LOW); mobile money needs the payer's reference, once (CONFLICT
   * MOBILE_MONEY_REFERENCE_USED). Nothing is written when anything is refused. Loyalty points are earned by an attached
   * customer as at any completion; `order.status_changed.v2` (COMPLETED) is the only message recorded. With an
   * `idempotencyKey` (scoped to the cashier, stored as Order.placementKey) a repeat returns the sale already recorded
   * and writes nothing, also when the two calls race.
   */
  async record(params: RecordCounterSaleParams, cashierId: string): Promise<OrderWithItems> {
    this.assertLines(params.lines);
    const buyerProblem = counterSaleBuyerProblem(params);
    if (buyerProblem) throw badRequest('INVALID_COUNTER_SALE', buyerProblem);
    const products = await this.repository.lineProducts(params.lines.map((line) => line.variantId));
    const serialsProblem = counterSaleSerialsProblem(params.lines, products);
    if (serialsProblem) throw badRequest(serialsProblem.reason, serialsProblem.message);
    const key = params.idempotencyKey ? counterSaleKey(cashierId, params.idempotencyKey) : undefined;
    const orderId = await placeOrBusy(() =>
      this.repository.runPlacementTransaction(async (tx) => {
        if (key) {
          // Repeats of one key queue on this lock, so the second sees the sale the first committed.
          await this.repository.lockSaleKey(tx, key);
          const recorded = await this.ordersRepository.findByPlacementKey(key, tx);
          if (recorded) return recorded.id;
        }
        const sale = await this.orders.priceSale(this.pricingOf(params), tx);
        if (sale.snapshot.quoteHash !== params.quoteHash) throw quoteChanged();
        const payment = counterPayment(
          {
            method: params.paymentMethod,
            amountTendered: params.amountTendered,
            mobileMoneyReference: params.mobileMoneyReference,
          },
          sale.snapshot.grandTotal,
        );
        if (
          payment.method === CounterPaymentMethod.MOBILE_MONEY &&
          (await this.repository.mobileMoneyReferenceTaken(tx, payment.reference))
        ) {
          throw new ConflictException({
            message: 'That mobile money transaction is already recorded for another sale',
            extensions: { reason: MOBILE_MONEY_REFERENCE_USED },
          });
        }
        const order = await this.orders.placeSale(tx, sale, {
          placedById: cashierId,
          placementKey: key,
          contactName: sale.customer ? (sale.customer.name ?? null) : (params.walkInName?.trim() ?? null),
          contactPhone: sale.customer ? (sale.customer.phoneNumber ?? null) : (params.walkInPhone ?? null),
        });
        await this.move(tx, order.id, OrderStatus.PLACED, OrderStatus.CONFIRMED, cashierId, 'Paid at the counter');
        const now = new Date();
        const captured = await this.repository.capturePayment(
          tx,
          { orderId: order.id, amount: order.grandTotal, currency: order.currency, cashierId, at: now },
          payment,
        );
        await this.stockLedger.consumeOrder(tx, order.id, cashierId);
        await this.handOver(tx, order, params.lines, cashierId);
        await this.move(tx, order.id, OrderStatus.IN_FULFILMENT, OrderStatus.COMPLETED, cashierId, HANDOVER_REASON);
        await this.loyalty.settleOrder(tx, order.id, now, true);
        await this.outbox.record(tx, {
          type: 'order.status_changed.v2',
          aggregateId: order.id,
          payload: { orderId: order.id, from: OrderStatus.IN_FULFILMENT, to: OrderStatus.COMPLETED },
        });
        await this.audit(tx, order, payment, captured, cashierId);
        return order.id;
      }),
    );
    return (await this.ordersRepository.findById(orderId))!;
  }

  private assertLines(lines: CounterSaleLine[]): void {
    const problem = counterSaleLinesProblem(lines);
    if (problem) throw badRequest('INVALID_COUNTER_SALE', problem);
  }

  private pricingOf(params: CounterSaleQuoteParams) {
    return {
      lines: params.lines.map(({ variantId, quantity }) => ({ variantId, quantity })),
      customerId: params.customerId ?? null,
      pickupLocationId: params.pickupLocationId,
      couponCode: params.couponCode,
    };
  }

  /**
   * One shipment of every unit, handed over at once: the serials named are assigned to its lines, dispatch
   * (READY_FOR_PICKUP) marks them SOLD (refused unless every serialised unit has one) and starts fulfilment, and
   * DELIVERED starts their warranty. No shipment milestone is announced: the customer is at the counter.
   */
  private async handOver(tx: Tx, order: OrderWithItems, lines: CounterSaleLine[], cashierId: string): Promise<void> {
    const shipment = await this.shipmentsRepository.create(
      tx,
      order.id,
      order.items.map((item) => ({ orderItemId: item.id, quantity: item.quantity })),
      cashierId,
    );
    const source = { actorId: cashierId, refType: 'Order', refId: order.id };
    for (const line of lines) {
      if (!line.serials?.length) continue;
      const item = order.items.find((candidate) => candidate.variantId === line.variantId)!;
      const shipmentItem = shipment.items.find((candidate) => candidate.orderItemId === item.id)!;
      await this.serialUnits.assign(tx, shipmentItem.id, line.serials, source);
    }
    const context = { actorId: cashierId, reason: HANDOVER_REASON };
    const ready = await this.ordersRepository.transitionShipment(
      tx,
      shipment.id,
      ShipmentStatus.PENDING,
      ShipmentStatus.READY_FOR_PICKUP,
      context,
    );
    if (!ready) throw this.changedMeanwhile(order.id);
    await this.move(tx, order.id, OrderStatus.CONFIRMED, OrderStatus.IN_FULFILMENT, cashierId, HANDOVER_REASON);
    await this.serialUnits.dispatchShipment(tx, shipment.id, { ...source, refType: 'Shipment', refId: shipment.id });
    const delivered = await this.ordersRepository.transitionShipment(
      tx,
      shipment.id,
      ShipmentStatus.READY_FOR_PICKUP,
      ShipmentStatus.DELIVERED,
      context,
    );
    if (!delivered) throw this.changedMeanwhile(order.id);
    await this.serialUnits.startWarranty(tx, shipment.id, delivered.deliveredAt!);
  }

  private async move(
    tx: Tx,
    orderId: string,
    from: OrderStatus,
    to: OrderStatus,
    actorId: string,
    reason: string,
  ): Promise<void> {
    const moved = await this.ordersRepository.transitionStatus(tx, orderId, to, [from], { actorId, reason });
    if (!moved) throw this.changedMeanwhile(orderId);
  }

  private async audit(
    tx: Tx,
    order: OrderWithItems,
    payment: CounterPayment,
    captured: { attemptId: string; cashCollectionId: string | null },
    cashierId: string,
  ): Promise<void> {
    await this.auditService.log(
      {
        entity: 'Order',
        entityId: order.id,
        action: 'CREATE',
        userId: cashierId,
        details: {
          counterSale: true,
          orderNumber: order.orderNumber,
          customerId: order.userId,
          stockLocationId: order.stockLocationId,
          grandTotal: order.grandTotal.toFixed(2),
          currency: order.currency,
          paymentMethod: payment.method,
          paymentId: captured.attemptId,
          ...(payment.method === CounterPaymentMethod.CASH
            ? {
                cashCollectionId: captured.cashCollectionId,
                amountTendered: payment.amountTendered.toFixed(2),
                change: payment.change.toFixed(2),
              }
            : { mobileMoneyReference: payment.reference }),
          lines: order.items.map(({ variantId, quantity, lineTotal }) => ({
            variantId,
            quantity,
            lineTotal: lineTotal.toFixed(2),
          })),
        },
      },
      tx,
    );
  }

  private changedMeanwhile(orderId: string): ConflictException {
    return conflict(
      Refusal.INVALID_STATUS_TRANSITION,
      `Order "${orderId}" was changed by another request; reload it and try again`,
    );
  }
}
