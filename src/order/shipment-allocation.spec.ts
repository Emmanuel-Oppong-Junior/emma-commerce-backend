import { PaymentMethod, ShipmentStatus } from '../generated/prisma/client';
import {
  AllocatedShipment,
  COD_ORDER_NOT_SPLIT,
  isOrderDelivered,
  NOTHING_TO_SHIP,
  planShipment,
  SHIPMENT_QUANTITY_EXCEEDED,
  unshippedQuantities,
} from './shipment-allocation';

const { ONLINE, CASH_ON_DELIVERY } = PaymentMethod;
const lines = [
  { id: 'a', quantity: 3 },
  { id: 'b', quantity: 1 },
];
const shipped = (status: ShipmentStatus, a: number, b = 0): AllocatedShipment => ({
  status,
  items: [...(a > 0 ? [{ orderItemId: 'a', quantity: a }] : []), ...(b > 0 ? [{ orderItemId: 'b', quantity: b }] : [])],
});

const none = new Map<string, number>();

describe('unshippedQuantities', () => {
  it('takes every non-cancelled shipment off the ordered quantities', () => {
    const remaining = unshippedQuantities(
      lines,
      [
        shipped(ShipmentStatus.DELIVERED, 1),
        shipped(ShipmentStatus.PENDING, 1, 1),
        shipped(ShipmentStatus.CANCELLED, 1),
      ],
      none,
    );

    expect(Object.fromEntries(remaining)).toEqual({ a: 1, b: 0 });
  });

  it('takes refunded units off too, never below zero (UAT-058)', () => {
    const remaining = unshippedQuantities(
      lines,
      [shipped(ShipmentStatus.DELIVERED, 1, 1)],
      new Map([
        ['a', 1],
        ['b', 1],
      ]),
    );

    expect(Object.fromEntries(remaining)).toEqual({ a: 1, b: 0 });
  });

  it('gives a returned shipment’s units back, like a cancelled one (UAT-078)', () => {
    const remaining = unshippedQuantities(
      lines,
      [shipped(ShipmentStatus.DELIVERED, 1), shipped(ShipmentStatus.RETURNED, 2, 1)],
      none,
    );

    expect(Object.fromEntries(remaining)).toEqual({ a: 2, b: 1 });
  });
});

describe('planShipment', () => {
  it('ships every unshipped unit when no lines are requested, leaving out lines already shipped', () => {
    expect(planShipment(ONLINE, lines, [shipped(ShipmentStatus.PACKED, 1, 1)], none)).toEqual({
      ok: true,
      lines: [{ orderItemId: 'a', quantity: 2 }],
    });
  });

  it('ships the requested units within what is unshipped', () => {
    expect(
      planShipment(ONLINE, lines, [shipped(ShipmentStatus.PENDING, 1)], none, [{ orderItemId: 'a', quantity: 2 }]),
    ).toEqual({
      ok: true,
      lines: [{ orderItemId: 'a', quantity: 2 }],
    });
  });

  it('refuses over-allocation as a conflict', () => {
    expect(
      planShipment(ONLINE, lines, [shipped(ShipmentStatus.PENDING, 2)], none, [{ orderItemId: 'a', quantity: 2 }]),
    ).toEqual({
      ok: false,
      conflict: true,
      reason: SHIPMENT_QUANTITY_EXCEEDED,
      problem: 'Order line "a" has 1 unit(s) left to ship; 2 requested',
    });
  });

  it('gives a cancelled shipment’s units back', () => {
    expect(
      planShipment(ONLINE, lines, [shipped(ShipmentStatus.CANCELLED, 3)], none, [{ orderItemId: 'a', quantity: 3 }]).ok,
    ).toBe(true);
  });

  it('leaves refunded units out of a new shipment, and refuses them when named (UAT-058)', () => {
    const refunded = new Map([['b', 1]]);
    expect(planShipment(ONLINE, lines, [shipped(ShipmentStatus.DELIVERED, 1)], refunded)).toEqual({
      ok: true,
      lines: [{ orderItemId: 'a', quantity: 2 }],
    });
    expect(
      planShipment(ONLINE, lines, [shipped(ShipmentStatus.DELIVERED, 1)], refunded, [
        { orderItemId: 'b', quantity: 1 },
      ]),
    ).toEqual({
      ok: false,
      conflict: true,
      reason: SHIPMENT_QUANTITY_EXCEEDED,
      problem: 'Order line "b" has 0 unit(s) left to ship; 1 requested',
    });
    expect(
      planShipment(
        ONLINE,
        lines,
        [shipped(ShipmentStatus.DELIVERED, 2)],
        new Map([
          ['a', 1],
          ['b', 1],
        ]),
      ),
    ).toMatchObject({ ok: false, reason: NOTHING_TO_SHIP });
  });

  it('ships a returned shipment’s units again (UAT-078)', () => {
    expect(planShipment(ONLINE, lines, [shipped(ShipmentStatus.RETURNED, 3, 1)], none)).toEqual({
      ok: true,
      lines: [
        { orderItemId: 'a', quantity: 3 },
        { orderItemId: 'b', quantity: 1 },
      ],
    });
  });

  it('refuses when everything is already in a shipment', () => {
    expect(planShipment(ONLINE, lines, [shipped(ShipmentStatus.PENDING, 3, 1)], none)).toMatchObject({
      ok: false,
      conflict: true,
      reason: NOTHING_TO_SHIP,
    });
  });

  it.each([
    [[{ orderItemId: 'x', quantity: 1 }], 'Order line "x" is not on this order'],
    [
      [
        { orderItemId: 'a', quantity: 1 },
        { orderItemId: 'a', quantity: 1 },
      ],
      'Order line "a" is named twice',
    ],
    [[{ orderItemId: 'a', quantity: 0 }], 'Quantity of order line "a" must be a whole number above 0'],
  ])('refuses a bad request %#', (requested, problem) => {
    expect(planShipment(ONLINE, lines, [], none, requested)).toEqual({ ok: false, problem });
  });

  it('ships a cash-on-delivery order only whole, in one shipment', () => {
    expect(planShipment(CASH_ON_DELIVERY, lines, [], none)).toEqual({
      ok: true,
      lines: [
        { orderItemId: 'a', quantity: 3 },
        { orderItemId: 'b', quantity: 1 },
      ],
    });
    expect(planShipment(CASH_ON_DELIVERY, lines, [], none, [{ orderItemId: 'a', quantity: 3 }])).toMatchObject({
      ok: false,
      reason: COD_ORDER_NOT_SPLIT,
    });
    expect(planShipment(CASH_ON_DELIVERY, lines, [shipped(ShipmentStatus.CANCELLED, 3, 1)], none).ok).toBe(true);
  });
});

describe('isOrderDelivered', () => {
  it('is true once every unit is in a delivered shipment', () => {
    expect(
      isOrderDelivered(lines, [shipped(ShipmentStatus.DELIVERED, 2), shipped(ShipmentStatus.DELIVERED, 1, 1)], none),
    ).toBe(true);
  });

  it('is false while another shipment is still open, or units are not shipped', () => {
    expect(
      isOrderDelivered(
        lines,
        [shipped(ShipmentStatus.DELIVERED, 2, 1), shipped(ShipmentStatus.OUT_FOR_DELIVERY, 1)],
        none,
      ),
    ).toBe(false);
    expect(isOrderDelivered(lines, [shipped(ShipmentStatus.DELIVERED, 2, 1)], none)).toBe(false);
  });

  it('is false while a returned shipment’s units are neither shipped again nor refunded (UAT-078)', () => {
    const returned = [shipped(ShipmentStatus.DELIVERED, 1, 1), shipped(ShipmentStatus.RETURNED, 2)];
    expect(isOrderDelivered(lines, returned, none)).toBe(false);
    expect(isOrderDelivered(lines, returned, new Map([['a', 2]]))).toBe(true);
  });

  it('counts refunded units as done, but needs a delivery', () => {
    const refunded = new Map([['a', 1]]);
    expect(
      isOrderDelivered(
        lines,
        [shipped(ShipmentStatus.DELIVERED, 2, 1), shipped(ShipmentStatus.CANCELLED, 1)],
        refunded,
      ),
    ).toBe(true);
    expect(
      isOrderDelivered(
        lines,
        [shipped(ShipmentStatus.CANCELLED, 3, 1)],
        new Map([
          ['a', 3],
          ['b', 1],
        ]),
      ),
    ).toBe(false);
  });
});
