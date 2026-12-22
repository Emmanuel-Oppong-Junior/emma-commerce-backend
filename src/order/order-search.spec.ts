import { FulfillmentType, OrderStatus, PaymentMethod } from '../generated/prisma/client';
import { orderSearchProblem, orderSearchWhere, phoneForms } from './order-search';

describe('phoneForms', () => {
  it.each(['0244123456', '+233244123456', '233 24 412 3456', '00233-244-123-456'])(
    'gives every stored form of the Ghana number %s',
    (phone) => {
      expect(phoneForms(phone)).toEqual(['+233244123456', '0244123456', '233244123456', '00233244123456']);
    },
  );

  it('keeps any other number as typed, without separators', () => {
    expect(phoneForms('+44 20 7946 0958')).toEqual(['+442079460958']);
  });
});

describe('orderSearchProblem', () => {
  it('accepts an empty search', () => {
    expect(orderSearchProblem({})).toBeNull();
  });

  it('refuses a date range that ends before it starts', () => {
    const at = new Date('2026-12-01T00:00:00Z');

    expect(orderSearchProblem({ placedFrom: at, placedTo: at })).toBe('placedFrom must be before placedTo');
  });

  it('refuses a name shorter than three characters', () => {
    expect(orderSearchProblem({ name: ' Ab ' })).toBe('name must have at least 3 characters');
  });

  it.each([{ phone: ' - ' }, { email: '  ' }])('refuses a blank %o', (search) => {
    expect(orderSearchProblem(search)).not.toBeNull();
  });
});

describe('orderSearchWhere', () => {
  it('lists every live order without criteria', () => {
    expect(orderSearchWhere({})).toEqual({ AND: [{ deleted: false }] });
  });

  it('combines every criterion given', () => {
    const placedFrom = new Date('2026-12-01T00:00:00Z');
    const placedTo = new Date('2026-12-02T00:00:00Z');

    expect(
      orderSearchWhere({
        status: OrderStatus.CONFIRMED,
        orderNumber: 10170,
        fulfillmentType: FulfillmentType.PICKUP,
        paymentMethod: PaymentMethod.CASH_ON_DELIVERY,
        placedFrom,
        placedTo,
        phone: '024 412 3456',
        email: ' Adwoa@Example.com ',
        name: ' adwoa ',
      }),
    ).toEqual({
      AND: [
        { deleted: false },
        { status: OrderStatus.CONFIRMED },
        { orderNumber: 10170 },
        { fulfillmentType: FulfillmentType.PICKUP },
        { paymentMethod: PaymentMethod.CASH_ON_DELIVERY },
        { createdAt: { gte: placedFrom, lt: placedTo } },
        {
          OR: [
            { contactPhone: { in: phoneForms('0244123456') } },
            { guestPhone: { in: phoneForms('0244123456') } },
            { codPhone: { in: phoneForms('0244123456') } },
            { user: { is: { phoneNumber: { in: phoneForms('0244123456') } } } },
          ],
        },
        {
          OR: [
            { contactEmail: { equals: 'adwoa@example.com', mode: 'insensitive' } },
            { user: { is: { email: 'adwoa@example.com' } } },
          ],
        },
        {
          OR: [
            { contactName: { contains: 'adwoa', mode: 'insensitive' } },
            { user: { is: { name: { contains: 'adwoa', mode: 'insensitive' } } } },
          ],
        },
      ],
    });
  });

  it('escapes LIKE wildcards in a name, so they match only themselves', () => {
    expect(orderSearchWhere({ name: ' 50%_off\\ ' }).AND).toContainEqual({
      OR: [
        { contactName: { contains: '50\\%\\_off\\\\', mode: 'insensitive' } },
        { user: { is: { name: { contains: '50\\%\\_off\\\\', mode: 'insensitive' } } } },
      ],
    });
  });

  it('takes an open-ended date range', () => {
    const placedFrom = new Date('2026-12-01T00:00:00Z');

    expect(orderSearchWhere({ placedFrom }).AND).toContainEqual({ createdAt: { gte: placedFrom, lt: undefined } });
  });

  it('finds orders with a shipment in a status, e.g. failed deliveries to call back (UAT-097)', () => {
    expect(orderSearchWhere({ shipmentStatus: 'FAILED_DELIVERY' }).AND).toContainEqual({
      shipments: { some: { status: 'FAILED_DELIVERY' } },
    });
  });
});
