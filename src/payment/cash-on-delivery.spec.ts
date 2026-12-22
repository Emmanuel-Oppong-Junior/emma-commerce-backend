import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import {
  FulfillmentType,
  OrderStatus,
  PaymentIntentStatus,
  PaymentMethod,
  PaymentStatus,
  ShipmentStatus,
} from '../generated/prisma/client';
import { assertCodCollectable, CollectableOrder } from './cash-on-delivery';

const shipped: CollectableOrder = {
  status: OrderStatus.IN_FULFILMENT,
  deleted: false,
  paymentMethod: PaymentMethod.CASH_ON_DELIVERY,
  paymentIntent: null,
  shipments: [{ id: 'ship1', status: ShipmentStatus.OUT_FOR_DELIVERY }],
};

const check = (order: CollectableOrder | null) => () => assertCodCollectable(order, 'order1');

describe('assertCodCollectable', () => {
  it('accepts a dispatched cash-on-delivery order with no payment yet', () => {
    expect(check(shipped)).not.toThrow();
  });

  it('accepts a pickup order waiting at the counter the same way as a delivery order', () => {
    const pickup = {
      ...shipped,
      fulfillmentType: FulfillmentType.PICKUP,
      shipments: [{ id: 'ship1', status: ShipmentStatus.READY_FOR_PICKUP }],
    };

    expect(check(pickup)).not.toThrow();
  });

  it('accepts an order whose intent exists but is unpaid', () => {
    expect(check({ ...shipped, paymentIntent: { status: PaymentIntentStatus.PENDING, attempts: [] } })).not.toThrow();
  });

  it('treats a missing or soft-deleted order as not found', () => {
    expect(check(null)).toThrow(new NotFoundException('Order "order1" not found'));
    expect(check({ ...shipped, deleted: true })).toThrow(new NotFoundException('Order "order1" not found'));
  });

  it('refuses an online order', () => {
    expect(check({ ...shipped, paymentMethod: PaymentMethod.ONLINE })).toThrow(
      new BadRequestException('Order "order1" is not a cash-on-delivery order'),
    );
  });

  const DISPATCH_FIRST =
    'Cash is recorded once a shipment of it is out for delivery or ready for pickup: create the shipment (createShipment) and move it there first';

  it.each([OrderStatus.PLACED, OrderStatus.CONFIRMED])(
    'refuses an order in %s, saying to create and dispatch a shipment first (UAT-101)',
    (status) => {
      expect(check({ ...shipped, status })).toThrow(
        new ConflictException(`Order "order1" is ${status}, not yet in fulfilment. ${DISPATCH_FIRST}`),
      );
    },
  );

  it.each([OrderStatus.COMPLETED, OrderStatus.CANCELLED])(
    'refuses a finished order (%s): cash can no longer be recorded',
    (status) => {
      expect(check({ ...shipped, status })).toThrow(
        new ConflictException(`Order "order1" is ${status}; cash can no longer be recorded for it`),
      );
    },
  );

  it.each([OrderStatus.PLACED, OrderStatus.CONFIRMED, OrderStatus.COMPLETED, OrderStatus.CANCELLED])(
    'refuses an order in %s with the status in extensions',
    (status) => {
      expect(check({ ...shipped, status })).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({ extensions: { reason: 'INVALID_STATUS_TRANSITION', status } }),
        }),
      );
    },
  );

  it.each([[[]], [[{ id: 'ship1', status: ShipmentStatus.PACKED }]]])(
    'refuses an order in fulfilment that has not been dispatched (shipments %j)',
    (shipments) => {
      expect(check({ ...shipped, shipments })).toThrow(
        new ConflictException(`Order "order1" has not been dispatched. ${DISPATCH_FIRST}`),
      );
    },
  );

  it('refuses an order whose payment is already recorded', () => {
    const paid = { ...shipped, paymentIntent: { status: PaymentIntentStatus.CAPTURED, attempts: [] } };
    const completed = {
      ...shipped,
      paymentIntent: { status: PaymentIntentStatus.PENDING, attempts: [{ status: PaymentStatus.CAPTURED }] },
    };
    const alreadyRecorded = new ConflictException('Payment for order "order1" has already been recorded');

    expect(check(paid)).toThrow(alreadyRecorded);
    expect(check(completed)).toThrow(alreadyRecorded);
    expect(check(paid)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ extensions: { reason: 'CASH_ALREADY_RECORDED' } }),
      }),
    );
  });
});
