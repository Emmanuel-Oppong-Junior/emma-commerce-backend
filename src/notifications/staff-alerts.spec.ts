import { StaffAlerts } from './staff-alerts';

function build(shipment: unknown) {
  const prisma = {
    shipment: { findUnique: jest.fn().mockResolvedValue(shipment) },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'staff1', email: 'staff1@shop.test' }]) },
  };
  const dispatcher = { deliver: jest.fn().mockResolvedValue(undefined) };
  const logger = { warn: jest.fn() };
  return { prisma, dispatcher, logger, alerts: new StaffAlerts(prisma as never, dispatcher as never, logger as never) };
}

const payload = { orderId: 'order1', shipmentId: 'ship1', status: 'FAILED_DELIVERY' as const, trackingNumber: null };

describe('StaffAlerts.deliveryFailed (UAT-097)', () => {
  it('emails and feeds every active holder of order.fulfil with the rider and reason', async () => {
    const { alerts, prisma, dispatcher } = build({
      order: { orderNumber: 10117 },
      rider: { name: 'Yaw Rider' },
      events: [{ reason: 'Customer not reachable' }],
    });

    await alerts.deliveryFailed(payload, 'evt1');

    expect(JSON.stringify(prisma.user.findMany.mock.calls[0][0])).toContain('order.fulfil');
    const data = { orderNumber: 10117, reason: 'Customer not reachable', riderName: 'Yaw Rider' };
    expect(dispatcher.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        dedupeKey: 'evt1:staff1:EMAIL',
        template: 'staff.delivery_failed',
        to: 'staff1@shop.test',
        data,
        ref: { type: 'Order', id: 'order1' },
      }),
    );
    expect(dispatcher.deliver).toHaveBeenCalledWith(
      expect.objectContaining({ dedupeKey: 'evt1:staff1:IN_APP', channel: 'IN_APP', data }),
    );
  });

  it('sends nothing, with a warning, for a shipment that no longer exists', async () => {
    const { alerts, dispatcher, logger } = build(null);

    await alerts.deliveryFailed(payload, 'evt1');

    expect(dispatcher.deliver).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });
});
