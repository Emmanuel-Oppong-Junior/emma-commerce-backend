import { badRequest } from '../commons/refusals';
import { Decimal } from '@prisma/client/runtime/client';
import { PaymentIntentStatus, PaymentMethod, Prisma, ShipmentStatus } from '../generated/prisma/client';
import { PAID_INTENT_STATUSES } from '../payment/payment-intent-status';
import { RiderDelivery, RiderDeliveryAddress } from './entities/rider-delivery.entity';

/** What a rider's view of a shipment is read with: the delivery facts only, nothing about costs or other orders. */
export const RIDER_DELIVERY_SELECT = {
  id: true,
  status: true,
  assignedAt: true,
  dispatchedAt: true,
  deliveredAt: true,
  cancelledAt: true,
  events: { select: { to: true, createdAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 },
  order: {
    select: {
      orderNumber: true,
      paymentMethod: true,
      grandTotal: true,
      contactPhone: true,
      shippingAddressSnapshot: true,
      paymentIntent: { select: { status: true } },
    },
  },
  items: {
    select: { quantity: true, orderItem: { select: { productName: true, sku: true } } },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.ShipmentSelect;

export type RiderDeliveryRow = Prisma.ShipmentGetPayload<{ select: typeof RIDER_DELIVERY_SELECT }>;

/** The open statuses a rider's list shows when no status is asked for: everything not delivered, returned or cancelled. */
export const OPEN_DELIVERY_STATUSES: ShipmentStatus[] = [
  ShipmentStatus.PENDING,
  ShipmentStatus.PICKING,
  ShipmentStatus.PACKED,
  ShipmentStatus.OUT_FOR_DELIVERY,
  ShipmentStatus.FAILED_DELIVERY,
];

const CLOSED_DELIVERY_STATUSES: ShipmentStatus[] = [
  ShipmentStatus.DELIVERED,
  ShipmentStatus.RETURNED,
  ShipmentStatus.CANCELLED,
];

/**
 * Data minimisation (P11-O.3, Data Protection Act 2012): a rider sees the recipient's full details only while the
 * delivery is open or on the UTC day it closed (Ghana keeps UTC); a closed delivery of unknown time is minimised.
 */
export function showsRecipientDetails(status: ShipmentStatus, closedAt: Date | null, now: Date): boolean {
  if (!CLOSED_DELIVERY_STATUSES.includes(status)) return true;
  return closedAt !== null && closedAt.toISOString().slice(0, 10) === now.toISOString().slice(0, 10);
}

/** When the shipment reached its current status: the latest status event into it, else the stamped time. */
function reachedStatusAt(row: RiderDeliveryRow): Date | null {
  const latest = row.events[0];
  if (latest?.to === row.status) return latest.createdAt;
  if (row.status === ShipmentStatus.DELIVERED) return row.deliveredAt;
  if (row.status === ShipmentStatus.CANCELLED) return row.cancelledAt;
  return null;
}

function firstName(name: string | null): string | null {
  return name?.trim().split(/\s+/)[0] ?? null;
}

/** The UTC day [from, to) of a YYYY-MM-DD date (Ghana keeps UTC all year); BAD_REQUEST for a day that does not exist. */
export function dayRange(date: string): { from: Date; to: Date } {
  const from = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(from.getTime()) || from.toISOString().slice(0, 10) !== date) {
    throw badRequest('INVALID_DATE', `date "${date}" is not a calendar day`);
  }
  return { from, to: new Date(from.getTime() + 24 * 60 * 60 * 1000) };
}

function text(snapshot: Record<string, unknown>, key: string): string | null {
  const value = snapshot[key];
  return typeof value === 'string' && value.trim() ? value : null;
}

function coordinate(snapshot: Record<string, unknown>, key: string): number | null {
  const value = snapshot[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Cash on delivery not yet paid: the rider collects the order total. */
export function amountToCollect(
  paymentMethod: PaymentMethod,
  grandTotal: Decimal,
  intentStatus: PaymentIntentStatus | null,
): Decimal | null {
  if (paymentMethod !== PaymentMethod.CASH_ON_DELIVERY) return null;
  if (intentStatus && PAID_INTENT_STATUSES.includes(intentStatus)) return null;
  return grandTotal;
}

export function toRiderDelivery(row: RiderDeliveryRow, now: Date): RiderDelivery {
  const { order } = row;
  const snapshot = (order.shippingAddressSnapshot ?? {}) as Record<string, unknown>;
  const full = showsRecipientDetails(row.status, reachedStatusAt(row), now);
  const address: RiderDeliveryAddress | null = order.shippingAddressSnapshot
    ? {
        street: full ? text(snapshot, 'street') : null,
        area: text(snapshot, 'area'),
        city: text(snapshot, 'city'),
        region: text(snapshot, 'region'),
        landmark: full ? text(snapshot, 'landmark') : null,
        ghanaPostGps: full ? text(snapshot, 'ghanaPostGps') : null,
        latitude: full ? coordinate(snapshot, 'latitude') : null,
        longitude: full ? coordinate(snapshot, 'longitude') : null,
      }
    : null;
  const recipientName = text(snapshot, 'recipientName');
  return {
    shipmentId: row.id,
    status: row.status,
    orderNumber: order.orderNumber,
    recipientName: full ? recipientName : firstName(recipientName),
    // A delivery order always has a contact phone (CHECK Order_contact_phone: only counter sales lack one).
    recipientPhone: full ? (text(snapshot, 'phone') ?? order.contactPhone!) : null,
    recipientDetailsHidden: !full,
    address,
    items: row.items.map(({ quantity, orderItem }) => ({
      productName: orderItem.productName,
      sku: orderItem.sku,
      quantity,
    })),
    amountToCollect: amountToCollect(order.paymentMethod, order.grandTotal, order.paymentIntent?.status ?? null),
    // Only assigned shipments are read for a rider, and the database ties assignedAt to riderId.
    assignedAt: row.assignedAt!,
    dispatchedAt: row.dispatchedAt,
    deliveredAt: row.deliveredAt,
  };
}
