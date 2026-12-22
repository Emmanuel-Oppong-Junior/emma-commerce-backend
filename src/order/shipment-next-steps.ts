import { FulfillmentType, OrderStatus, PaymentIntentStatus, ShipmentStatus } from '../generated/prisma/client';
import { STAFF_CANCELLABLE } from './order-status';
import { CANCELLABLE_SHIPMENT_STATUSES } from './shipment-status';

/** What staff can do with a shipment that needs them (P11-O.2, UAT-097, UAT-106). */
export enum ShipmentNextAction {
  /** Arrange it with the customer, then send it again (updateShipmentStatus OUT_FOR_DELIVERY / READY_FOR_PICKUP). */
  SEND_AGAIN = 'SEND_AGAIN',
  /** The goods came back to the shop (updateShipmentStatus RETURNED): their units are free again. */
  MARK_RETURNED = 'MARK_RETURNED',
  /** Ship the units again in a new shipment (createShipment). */
  SHIP_AGAIN = 'SHIP_AGAIN',
  /** Refund the units that will not ship (refundOrder); the order completes once nothing is left open. */
  REFUND_UNITS = 'REFUND_UNITS',
  /** Cancel the whole order (adminCancelOrder): the stock goes back, a paid order gets a refund to send. */
  CANCEL_ORDER = 'CANCEL_ORDER',
}

export interface ShipmentNextStep {
  action: ShipmentNextAction;
  operation: string;
  description: string;
}

export interface NextStepFacts {
  status: ShipmentStatus;
  fulfillmentType: FulfillmentType;
  orderStatus: OrderStatus;
  /** The order's payment intent status; null when it has none (cash on delivery before collection). */
  paymentStatus: PaymentIntentStatus | null;
  /** The status of every shipment of the order, this one included. */
  shipmentStatuses: ShipmentStatus[];
}

const PAID: PaymentIntentStatus[] = [PaymentIntentStatus.CAPTURED, PaymentIntentStatus.PARTIALLY_REFUNDED];

/**
 * The next steps staff can take on a shipment waiting for them: after a failed attempt, send it again once the
 * customer is reached or take it back; once returned, ship the units again, refund them (paid orders) or cancel the
 * order (while nothing else left the shop). Empty for any other shipment.
 */
export function shipmentNextSteps(facts: NextStepFacts): ShipmentNextStep[] {
  const open = facts.orderStatus === OrderStatus.CONFIRMED || facts.orderStatus === OrderStatus.IN_FULFILMENT;
  if (facts.status === ShipmentStatus.FAILED_DELIVERY && open) {
    const dispatch = facts.fulfillmentType === FulfillmentType.PICKUP ? 'READY_FOR_PICKUP' : 'OUT_FOR_DELIVERY';
    return [
      {
        action: ShipmentNextAction.SEND_AGAIN,
        operation: `updateShipmentStatus(${dispatch})`,
        description: 'Call the customer to arrange another attempt, then send the shipment out again',
      },
      {
        action: ShipmentNextAction.MARK_RETURNED,
        operation: 'updateShipmentStatus(RETURNED)',
        description: 'The goods are back in the shop: mark the shipment returned to ship again, refund or cancel',
      },
    ];
  }
  if (facts.status !== ShipmentStatus.RETURNED || !open) return [];
  const steps: ShipmentNextStep[] = [
    {
      action: ShipmentNextAction.SHIP_AGAIN,
      operation: 'createShipment',
      description: 'Ship the returned units again in a new shipment',
    },
  ];
  if (facts.paymentStatus !== null && PAID.includes(facts.paymentStatus)) {
    steps.push({
      action: ShipmentNextAction.REFUND_UNITS,
      operation: 'refundOrder',
      description: 'Refund the returned units; the order completes once every unit is delivered or refunded',
    });
  }
  const nothingLeftTheShop = facts.shipmentStatuses.every((status) => CANCELLABLE_SHIPMENT_STATUSES.includes(status));
  if (nothingLeftTheShop && STAFF_CANCELLABLE.includes(facts.orderStatus)) {
    steps.push({
      action: ShipmentNextAction.CANCEL_ORDER,
      operation: 'adminCancelOrder',
      description: 'Cancel the order: its stock goes back on the shelf and a paid order gets a refund to send',
    });
  }
  return steps;
}
