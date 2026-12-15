import { OrderStatus } from '../../generated/prisma/client';
import { OrderCompletion } from './order-completion.service';

const tx = { $queryRaw: jest.fn(), order: { updateMany: jest.fn() }, orderStatusEvent: { create: jest.fn() } };
const allocation = { findAllocation: jest.fn(), refundedUnits: jest.fn() };
const auditService = { log: jest.fn() };
const stockLedger = { restockUndispatched: jest.fn() };
const loyalty = { settleOrder: jest.fn() };
const outbox = { record: jest.fn() };

const completion = new OrderCompletion(
  allocation as never,
  auditService as never,
  stockLedger as never,
  loyalty as never,
  outbox as never,
);

const items = [{ orderItemId: 'item1', quantity: 1 }];

describe('OrderCompletion.completeIfDelivered', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    tx.$queryRaw.mockResolvedValue([{ status: OrderStatus.IN_FULFILMENT, paymentMethod: 'ONLINE' }]);
    tx.order.updateMany.mockResolvedValue({ count: 1 });
    allocation.findAllocation.mockResolvedValue({
      lines: [{ id: 'item1', quantity: 3 }],
      shipments: [
        { id: 'ship1', status: 'DELIVERED', items },
        { id: 'ship2', status: 'RETURNED', items: [{ orderItemId: 'item1', quantity: 2 }] },
      ],
    });
    allocation.refundedUnits.mockResolvedValue(new Map([['item1', 2]]));
  });

  it('completes once every unit is delivered or refunded, then earns points, restocks and records the event', async () => {
    await expect(completion.completeIfDelivered(tx as never, 'order1', { actorId: 'admin1' })).resolves.toBe(true);

    expect(allocation.refundedUnits).toHaveBeenCalledWith(tx, 'order1', 'PROCESSED');
    expect(tx.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'order1', status: OrderStatus.IN_FULFILMENT, deleted: false },
      data: { status: OrderStatus.COMPLETED },
    });
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ entity: 'Order', entityId: 'order1', action: 'STATUS_CHANGE', userId: 'admin1' }),
      tx,
    );
    expect(loyalty.settleOrder).toHaveBeenCalledWith(tx, 'order1', expect.any(Date), true);
    expect(stockLedger.restockUndispatched).toHaveBeenCalledWith(
      tx,
      'order1',
      expect.objectContaining({ actorId: 'admin1' }),
    );
    expect(outbox.record).toHaveBeenCalledWith(tx, {
      type: 'order.status_changed.v2',
      aggregateId: 'order1',
      payload: { orderId: 'order1', from: OrderStatus.IN_FULFILMENT, to: OrderStatus.COMPLETED },
    });
  });

  it('leaves the order in fulfilment while a returned shipment’s units are neither shipped again nor refunded', async () => {
    allocation.refundedUnits.mockResolvedValue(new Map([['item1', 1]]));

    await expect(completion.completeIfDelivered(tx as never, 'order1')).resolves.toBe(false);
    expect(tx.order.updateMany).not.toHaveBeenCalled();
    expect(stockLedger.restockUndispatched).not.toHaveBeenCalled();
  });

  it.each([
    [{ status: OrderStatus.IN_FULFILMENT, paymentMethod: 'CASH_ON_DELIVERY' }],
    [{ status: OrderStatus.COMPLETED, paymentMethod: 'ONLINE' }],
    [{ status: OrderStatus.CONFIRMED, paymentMethod: 'ONLINE' }],
  ])('does nothing for %o', async (order) => {
    tx.$queryRaw.mockResolvedValue([order]);

    await expect(completion.completeIfDelivered(tx as never, 'order1')).resolves.toBe(false);
    expect(allocation.findAllocation).not.toHaveBeenCalled();
  });
});
