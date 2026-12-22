import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { badRequest, conflict, Refusal } from '../commons/refusals';
import { Order, OrderItem, OrderStatus, PaymentMethod, Prisma, ShipmentStatus } from '../generated/prisma/client';
import { AuditService } from '../commons/audit.service';
import { StockLedgerService } from '../inventory/stock-ledger.service';
import { SerialUnitsService } from '../inventory/serials/serial-units.service';
import { OutboxService } from '../outbox/outbox.service';
import { FULFILLABLE_STATUSES } from './order-status';
import { OrderForFulfilment, OrdersRepository, ShipmentWithItems } from './order.repository';
import { planShipment, ShipmentLine } from './shipment-allocation';
import { isShipmentMilestone, shipmentStatusChanged } from './shipment-events';
import { canShipmentTransition, isDispatch, isShipmentOpen } from './shipment-status';
import { ShipmentsRepository } from './shipments.repository';
import { OrderAllocationRepository } from './completion/order-allocation.repository';
import { OrderCompletion } from './completion/order-completion.service';
import { riderMayMove } from '../delivery/rider-assignment';
import { proofRequired } from '../delivery/proof/proof-of-delivery';
import { shipmentNextSteps, ShipmentNextStep } from './shipment-next-steps';

type Tx = Prisma.TransactionClient;
type OrderWithItems = Order & { items: OrderItem[] };

/**
 * Shipments of an order (P5-B.1, staff with order.fulfil): created from the order's unshipped units, moved through the
 * shipment machine one at a time, cancelled before dispatch. Every change runs with the order row locked, so
 * allocations and order moves never race, and is audited. The order follows its shipments: the first step of any
 * shipment starts fulfilment; an online order completes when all its units are delivered (or refunded, OrderCompletion); a
 * cash-on-delivery order, never split, completes when its cash is recorded (recordCodPayment).
 */
export const FAILED_DELIVERY_REASON_REQUIRED = 'FAILED_DELIVERY_REASON_REQUIRED';

@Injectable()
export class ShipmentsService {
  constructor(
    private readonly shipmentsRepository: ShipmentsRepository,
    private readonly ordersRepository: OrdersRepository,
    private readonly auditService: AuditService,
    private readonly stockLedger: StockLedgerService,
    private readonly serialUnits: SerialUnitsService,
    private readonly outbox: OutboxService,
    private readonly allocation: OrderAllocationRepository,
    private readonly completion: OrderCompletion,
  ) {}

  /**
   * A PENDING shipment of a confirmed or in-fulfilment order with the given lines, or every unit left to ship (not in
   * a shipment, not refunded) when none are given. BAD_REQUEST for a line not on the order, named twice or with a quantity below 1, and for a
   * cash-on-delivery order not shipped whole (reason COD_ORDER_NOT_SPLIT); CONFLICT for more units than are unshipped
   * (SHIPMENT_QUANTITY_EXCEEDED) or nothing left to ship (NOTHING_TO_SHIP).
   */
  async createShipment(orderId: string, lines: ShipmentLine[] | undefined, actorId: string) {
    const shipmentId = await this.shipmentsRepository.runTransaction(async (tx) => {
      const order = await this.lockOrder(tx, orderId);
      const { lines: orderLines, shipments } = await this.allocation.findAllocation(tx, orderId);
      const refunded = await this.allocation.refundedUnits(tx, orderId, 'NOT_FAILED');
      const plan = planShipment(order.paymentMethod, orderLines, shipments, refunded, lines);
      if (!plan.ok) {
        const body = { message: plan.problem, ...(plan.reason && { extensions: { reason: plan.reason } }) };
        throw plan.conflict ? new ConflictException(body) : new BadRequestException(body);
      }
      const shipment = await this.shipmentsRepository.create(tx, orderId, plan.lines, actorId);
      await this.auditService.log(
        {
          entity: 'Shipment',
          entityId: shipment.id,
          action: 'CREATE',
          userId: actorId,
          details: { orderId, items: plan.lines.map(({ orderItemId, quantity }) => ({ orderItemId, quantity })) },
        },
        tx,
      );
      return shipment.id;
    });
    return this.shipmentsRepository.findWithHistory(shipmentId);
  }

  /**
   * Cancels a shipment that has not been dispatched: its units are unshipped again and the serials picked for it go
   * back on the shelf. An online order whose other shipments then hold every unit delivered (or refunded) completes.
   */
  async cancelShipment(shipmentId: string, actorId: string, reason?: string): Promise<OrderWithItems> {
    return this.shipmentsRepository.runTransaction(async (tx) => {
      const { order, shipment } = await this.lockShipment(tx, shipmentId);
      if (!canShipmentTransition(shipment.status, ShipmentStatus.CANCELLED, order.fulfillmentType)) {
        throw conflict(
          Refusal.INVALID_STATUS_TRANSITION,
          `Shipment "${shipmentId}" is ${shipment.status}; only a shipment not yet dispatched can be cancelled`,
          { status: shipment.status },
        );
      }
      const cancelled = await this.ordersRepository.transitionShipment(
        tx,
        shipmentId,
        shipment.status,
        ShipmentStatus.CANCELLED,
        { actorId, reason },
      );
      if (!cancelled) throw this.changedMeanwhile(order.id);
      await this.serialUnits.releaseShipment(tx, shipmentId, { actorId, refType: 'Shipment', refId: shipmentId });
      await this.auditService.log(
        {
          entity: 'Shipment',
          entityId: shipmentId,
          action: 'STATUS_CHANGE',
          userId: actorId,
          details: {
            orderId: order.id,
            from: shipment.status,
            to: ShipmentStatus.CANCELLED,
            ...(reason && { reason }),
          },
        },
        tx,
      );
      await this.completion.completeIfDelivered(tx, order.id, { actorId, reason });
      return this.ordersRepository.findForTransaction(tx, order.id);
    });
  }

  /**
   * Moves a shipment one step through the fulfilment machine. In the same transaction: the first step of any shipment
   * moves a CONFIRMED order to IN_FULFILMENT; dispatch (READY_FOR_PICKUP / OUT_FOR_DELIVERY) requires a serial
   * assigned to every serialised unit of the shipment, marks them SOLD and consumes a cash-on-delivery order's
   * reserved stock (its one shipment carries everything; only ACTIVE reservations are consumed, so once); DELIVERED
   * starts the warranty of the shipment's units; RETURNED puts its sold serial units back on the shelf, and its units
   * can be shipped again or refunded (UAT-078). Dispatch and delivery record `shipment.status_changed.v1`. An online
   * order completes (`order.status_changed.v2`) once its shipments hold every unit delivered or refunded. A
   * cash-on-delivery shipment is delivered by recording its cash (recordCodPayment); cancelling is cancelShipment.
   */
  async updateShipmentStatus(
    shipmentId: string,
    to: ShipmentStatus,
    actorId: string,
    reason?: string,
  ): Promise<OrderWithItems> {
    if (to === ShipmentStatus.CANCELLED) {
      throw badRequest(
        'USE_CANCEL_SHIPMENT',
        'Cancel a shipment with cancelShipment, which gives its units back to the order',
      );
    }
    if (to === ShipmentStatus.FAILED_DELIVERY && !reason?.trim()) {
      throw badRequest(
        FAILED_DELIVERY_REASON_REQUIRED,
        'Say why the delivery failed (customer not reachable, wrong address, refused...), as riders do',
      );
    }
    return this.shipmentsRepository.runTransaction(async (tx) => {
      const { order, shipment } = await this.lockShipment(tx, shipmentId);
      if (to === ShipmentStatus.DELIVERED && shipment.riderId) throw proofRequired(shipmentId);
      await this.moveLocked(tx, order, shipment, to, actorId, reason);
      return this.ordersRepository.findForTransaction(tx, order.id);
    });
  }

  /**
   * DELIVERED for a rider's shipment of an online order, on the caller's transaction with the order locked
   * (lockShipment), once its proof of delivery is recorded (P5-C.2).
   */
  async deliverWithProof(tx: Tx, order: OrderForFulfilment, shipment: ShipmentWithItems, actorId: string) {
    await this.moveLocked(tx, order, shipment, ShipmentStatus.DELIVERED, actorId);
  }

  /**
   * A rider's step on a shipment assigned to them (P5-C.1): out for delivery from packed or after a failed attempt, or
   * failed. NOT_FOUND for a shipment that is not theirs, whether or not it exists; CONFLICT for any other step.
   */
  async moveAsRider(shipmentId: string, to: ShipmentStatus, riderId: string, reason?: string): Promise<void> {
    const notYours = () => new NotFoundException(`Shipment "${shipmentId}" not found`);
    if ((await this.shipmentsRepository.findRiderId(shipmentId)) !== riderId) throw notYours();
    await this.shipmentsRepository.runTransaction(async (tx) => {
      const { order, shipment } = await this.lockShipment(tx, shipmentId);
      if (shipment.riderId !== riderId) throw notYours();
      if (!riderMayMove(shipment.status, to)) {
        throw conflict(
          Refusal.INVALID_STATUS_TRANSITION,
          `Shipment "${shipmentId}" is ${shipment.status}; a rider cannot move it to ${to}`,
          {
            status: shipment.status,
          },
        );
      }
      await this.moveLocked(tx, order, shipment, to, riderId, reason);
    });
  }

  /** One step of updateShipmentStatus on the caller's transaction, with the shipment's order locked (lockShipment). */
  private async moveLocked(
    tx: Tx,
    order: OrderForFulfilment,
    shipment: ShipmentWithItems,
    to: ShipmentStatus,
    actorId: string,
    reason?: string,
  ): Promise<void> {
    const shipmentId = shipment.id;
    if (to === ShipmentStatus.DELIVERED && order.paymentMethod === PaymentMethod.CASH_ON_DELIVERY) {
      throw badRequest(
        'COD_PAYMENT_REQUIRED',
        `Order "${order.id}" is paid on delivery; record the cash collected (recordCodPayment) to deliver it`,
      );
    }
    if (!canShipmentTransition(shipment.status, to, order.fulfillmentType)) {
      throw conflict(
        Refusal.INVALID_STATUS_TRANSITION,
        `Shipment "${shipmentId}" of order "${order.id}" cannot move from ${shipment.status} to ${to} ` +
          `(${order.fulfillmentType})`,
        { status: shipment.status },
      );
    }
    const moved = await this.ordersRepository.transitionShipment(tx, shipmentId, shipment.status, to, {
      actorId,
      reason,
    });
    if (!moved) throw this.changedMeanwhile(order.id);
    await this.auditService.log(
      {
        entity: 'Shipment',
        entityId: shipmentId,
        action: 'STATUS_CHANGE',
        userId: actorId,
        details: { orderId: order.id, from: shipment.status, to, ...(reason && { reason }) },
      },
      tx,
    );

    if (order.status === OrderStatus.CONFIRMED) {
      await this.moveOrder(tx, order.id, OrderStatus.CONFIRMED, OrderStatus.IN_FULFILMENT, actorId, reason);
    }
    if (isDispatch(to)) {
      await this.serialUnits.dispatchShipment(tx, shipmentId, { actorId, refType: 'Shipment', refId: shipmentId });
      if (order.paymentMethod === PaymentMethod.CASH_ON_DELIVERY) {
        await this.stockLedger.consumeOrder(tx, order.id, actorId);
      }
    }
    if (to === ShipmentStatus.DELIVERED) {
      await this.serialUnits.startWarranty(tx, shipmentId, moved.deliveredAt!);
    }
    if (to === ShipmentStatus.RETURNED) {
      await this.serialUnits.returnShipment(tx, shipmentId, { actorId, refType: 'Shipment', refId: shipmentId });
    }
    if (isShipmentMilestone(to)) await this.outbox.record(tx, shipmentStatusChanged(order.id, moved));
    if (!isShipmentOpen(to)) await this.completion.completeIfDelivered(tx, order.id, { actorId, reason });
  }

  /**
   * Sets the carrier and tracking number of a shipment of a confirmed or in-fulfilment order. A tracking number also
   * records `shipment.tracking_updated.v1` in the same transaction, which the worker turns into the customer email.
   */
  async updateShipping(
    shipmentId: string,
    trackingNumber: string | undefined,
    carrier: string | undefined,
    actorId: string,
  ): Promise<OrderWithItems> {
    return this.shipmentsRepository.runTransaction(async (tx) => {
      const { order, shipment } = await this.lockShipment(tx, shipmentId);
      if (shipment.status === ShipmentStatus.CANCELLED) {
        throw conflict(Refusal.INVALID_STATUS_TRANSITION, `Shipment "${shipmentId}" is cancelled`, {
          status: shipment.status,
        });
      }
      await this.ordersRepository.updateShipmentTracking(tx, shipmentId, { trackingNumber, carrier });
      await this.auditService.log(
        {
          entity: 'Shipment',
          entityId: shipmentId,
          action: 'UPDATE',
          userId: actorId,
          details: { orderId: order.id, trackingNumber, carrier },
        },
        tx,
      );
      if (trackingNumber) {
        await this.outbox.record(tx, {
          type: 'shipment.tracking_updated.v1',
          aggregateId: order.id,
          payload: { orderId: order.id, shipmentId, trackingNumber },
        });
      }
      return this.ordersRepository.findForTransaction(tx, order.id);
    });
  }

  /** What staff can do next with a shipment after a failed delivery or a return (P11-O.2); no read for others. */
  async nextSteps(shipment: { orderId: string; status: ShipmentStatus }): Promise<ShipmentNextStep[]> {
    if (shipment.status !== ShipmentStatus.FAILED_DELIVERY && shipment.status !== ShipmentStatus.RETURNED) return [];
    const order = await this.shipmentsRepository.findNextStepFacts(shipment.orderId);
    if (!order) return [];
    return shipmentNextSteps({
      status: shipment.status,
      fulfillmentType: order.fulfillmentType,
      orderStatus: order.status,
      paymentStatus: order.paymentIntent?.status ?? null,
      shipmentStatuses: order.shipments.map((other) => other.status),
    });
  }

  async getShipments(orderId: string) {
    return this.ordersRepository.findShipments(orderId);
  }

  /** Locks the order of a confirmed or in-fulfilment order for a fulfilment change. */
  private async lockOrder(tx: Tx, orderId: string): Promise<OrderForFulfilment> {
    const order = await this.ordersRepository.lockForFulfilment(tx, orderId);
    if (!order || order.deleted) throw new NotFoundException(`Order "${orderId}" not found`);
    if (!FULFILLABLE_STATUSES.includes(order.status)) {
      throw conflict(
        Refusal.INVALID_STATUS_TRANSITION,
        `Order "${orderId}" is ${order.status}; only ${FULFILLABLE_STATUSES.join(' or ')} orders can be fulfilled`,
        { status: order.status },
      );
    }
    return order;
  }

  /** Locks the shipment's order (see lockOrder), then reads the shipment as it is under that lock. */
  async lockShipment(tx: Tx, shipmentId: string): Promise<{ order: OrderForFulfilment; shipment: ShipmentWithItems }> {
    const orderId = await this.shipmentsRepository.findOrderId(tx, shipmentId);
    if (!orderId) throw new NotFoundException(`Shipment "${shipmentId}" not found`);
    const order = await this.lockOrder(tx, orderId);
    return { order, shipment: await this.shipmentsRepository.findShipment(tx, shipmentId) };
  }

  private async moveOrder(
    tx: Tx,
    orderId: string,
    from: OrderStatus,
    to: OrderStatus,
    actorId: string,
    reason?: string,
  ): Promise<void> {
    const moved = await this.ordersRepository.transitionStatus(tx, orderId, to, [from], { actorId, reason });
    if (!moved) throw this.changedMeanwhile(orderId);
    await this.auditService.log(
      {
        entity: 'Order',
        entityId: orderId,
        action: 'STATUS_CHANGE',
        userId: actorId,
        details: { from, to, ...(reason && { reason }) },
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
