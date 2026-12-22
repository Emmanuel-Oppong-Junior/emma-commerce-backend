import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { amountToCollect, dayRange, RiderDeliveryRow, showsRecipientDetails, toRiderDelivery } from './rider-delivery';

const NOW = new Date('2026-11-23T15:00:00Z');

const row = (overrides: Partial<RiderDeliveryRow['order']> = {}): RiderDeliveryRow => ({
  id: 'ship1',
  status: 'OUT_FOR_DELIVERY',
  assignedAt: new Date('2026-11-23T08:00:00Z'),
  dispatchedAt: new Date('2026-11-23T09:00:00Z'),
  deliveredAt: null,
  cancelledAt: null,
  events: [{ to: 'OUT_FOR_DELIVERY', createdAt: new Date('2026-11-23T09:00:00Z') }],
  order: {
    orderNumber: 1042,
    paymentMethod: 'CASH_ON_DELIVERY',
    grandTotal: new Prisma.Decimal('120.50'),
    contactPhone: '+233244000001',
    shippingAddressSnapshot: {
      recipientName: 'Ama Mensah',
      phone: '+233201112222',
      street: '12 Oxford St',
      area: 'Osu',
      city: 'Accra',
      region: 'GREATER_ACCRA',
      landmark: 'Opposite the bank',
      ghanaPostGps: 'GA-123-4567',
      latitude: 5.556,
      longitude: -0.1969,
      country: 'GH',
    },
    paymentIntent: null,
    ...overrides,
  },
  items: [{ quantity: 2, orderItem: { productName: 'Kente scarf', sku: 'KS-1' } }],
});

describe('rider delivery view', () => {
  it('carries only what the delivery needs: recipient, address, items and the cash to collect', () => {
    expect(toRiderDelivery(row(), NOW)).toEqual({
      shipmentId: 'ship1',
      status: 'OUT_FOR_DELIVERY',
      orderNumber: 1042,
      recipientName: 'Ama Mensah',
      recipientPhone: '+233201112222',
      recipientDetailsHidden: false,
      address: {
        street: '12 Oxford St',
        area: 'Osu',
        city: 'Accra',
        region: 'GREATER_ACCRA',
        landmark: 'Opposite the bank',
        ghanaPostGps: 'GA-123-4567',
        latitude: 5.556,
        longitude: -0.1969,
      },
      items: [{ productName: 'Kente scarf', sku: 'KS-1', quantity: 2 }],
      amountToCollect: new Prisma.Decimal('120.50'),
      assignedAt: new Date('2026-11-23T08:00:00Z'),
      dispatchedAt: new Date('2026-11-23T09:00:00Z'),
      deliveredAt: null,
    });
  });

  it('falls back to the order contact phone when the address has none', () => {
    const view = toRiderDelivery(row({ shippingAddressSnapshot: { street: 'x', phone: '' } }), NOW);
    expect(view.recipientPhone).toBe('+233244000001');
    expect(view.recipientName).toBeNull();
  });

  describe('recipient details (data minimisation)', () => {
    const closed = (status: RiderDeliveryRow['status'], at: Date | null, events: RiderDeliveryRow['events'] = []) => ({
      ...row(),
      status,
      deliveredAt: status === 'DELIVERED' ? at : null,
      cancelledAt: status === 'CANCELLED' ? at : null,
      events,
    });

    it('shows everything while a delivery is open, however old', () => {
      for (const status of ['PENDING', 'PACKED', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY'] as const) {
        expect(showsRecipientDetails(status, null, NOW)).toBe(true);
      }
    });

    it('shows everything on the UTC day a delivery closed, nothing personal from the next day', () => {
      expect(showsRecipientDetails('DELIVERED', new Date('2026-11-23T00:00:00Z'), NOW)).toBe(true);
      expect(showsRecipientDetails('DELIVERED', new Date('2026-11-22T23:59:59Z'), NOW)).toBe(false);
      expect(showsRecipientDetails('CANCELLED', new Date('2026-11-20T10:00:00Z'), NOW)).toBe(false);
      expect(showsRecipientDetails('RETURNED', null, NOW)).toBe(false);
    });

    it('keeps only the first name and the locality of a delivery closed before today', () => {
      const view = toRiderDelivery(closed('DELIVERED', new Date('2026-11-22T18:00:00Z')), NOW);
      expect(view).toMatchObject({
        recipientName: 'Ama',
        recipientPhone: null,
        recipientDetailsHidden: true,
        address: {
          street: null,
          area: 'Osu',
          city: 'Accra',
          region: 'GREATER_ACCRA',
          landmark: null,
          ghanaPostGps: null,
          latitude: null,
          longitude: null,
        },
        items: [{ productName: 'Kente scarf', sku: 'KS-1', quantity: 2 }],
      });
    });

    it('dates a closed delivery by the status event that closed it, else its stamp', () => {
      const returnedToday = closed('RETURNED', null, [{ to: 'RETURNED', createdAt: new Date('2026-11-23T08:00:00Z') }]);
      expect(toRiderDelivery(returnedToday, NOW).recipientDetailsHidden).toBe(false);
      const returnedUnknown = closed('RETURNED', null, [{ to: 'FAILED_DELIVERY', createdAt: NOW }]);
      expect(toRiderDelivery(returnedUnknown, NOW).recipientDetailsHidden).toBe(true);
      const deliveredToday = closed('DELIVERED', new Date('2026-11-23T11:00:00Z'));
      expect(toRiderDelivery(deliveredToday, NOW)).toMatchObject({
        recipientName: 'Ama Mensah',
        recipientPhone: '+233201112222',
        recipientDetailsHidden: false,
      });
    });
  });

  describe('amountToCollect', () => {
    const total = new Prisma.Decimal('99.00');

    it('is the order total for unpaid cash on delivery', () => {
      expect(amountToCollect('CASH_ON_DELIVERY', total, null)).toEqual(total);
      expect(amountToCollect('CASH_ON_DELIVERY', total, 'PENDING')).toEqual(total);
    });

    it('is nothing for an online order or cash already recorded', () => {
      expect(amountToCollect('ONLINE', total, 'CAPTURED')).toBeNull();
      expect(amountToCollect('CASH_ON_DELIVERY', total, 'CAPTURED')).toBeNull();
    });
  });

  describe('dayRange', () => {
    it('is the UTC day', () => {
      expect(dayRange('2026-11-23')).toEqual({
        from: new Date('2026-11-23T00:00:00Z'),
        to: new Date('2026-11-24T00:00:00Z'),
      });
    });

    it.each(['2026-02-30', '2026-13-01'])('refuses %s', (date) => {
      expect(() => dayRange(date)).toThrow(BadRequestException);
    });
  });
});
