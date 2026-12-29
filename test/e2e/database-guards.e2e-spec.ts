import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestApp } from '../helpers/app.helper';
import { resetDb, seedMinimal } from '../helpers/db.helper';
import { itWhereGuarded, refusalMessage } from '../helpers/guards.helper';
import { DeliveredOrder, seedDeliveredOrder } from '../helpers/returns.helper';

// The database guards no other spec probes (ADR-0008, ADR-0018 §6): PostgreSQL's triggers and Banner_link_check, and
// on MySQL the same rules from prisma/mysql/guards.sql. The other guards are probed next to their features.
describe('Database guards (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let order: DeliveredOrder;

  const deliveredOrder = () =>
    seedDeliveredOrder(prisma, {
      lines: [{ productId: 'seed_prod1', variantId: 'seed_var1', quantity: 2, unitPrice: 50 }],
    });
  const attemptOf = (orderId: string) =>
    prisma.paymentAttempt.findFirstOrThrow({ where: { intent: { orderId } }, select: { id: true } });

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    await resetDb(prisma);
    await seedMinimal(prisma);
    order = await deliveredOrder();
  });

  afterAll(async () => {
    await resetDb(prisma);
    await app.close();
  });

  itWhereGuarded('keeps the stock ledger append-only', async () => {
    const movement = await prisma.stockMovement.findFirstOrThrow({ where: { variantId: 'seed_var1' } });

    await expect(prisma.stockMovement.update({ where: { id: movement.id }, data: { note: 'edited' } })).rejects.toThrow(
      /StockMovement is append-only: UPDATE refused/,
    );
    await expect(prisma.stockMovement.delete({ where: { id: movement.id } })).rejects.toThrow(
      /StockMovement is append-only: DELETE refused/,
    );
  });

  itWhereGuarded('never deletes a refund line', async () => {
    const refund = await prisma.refund.create({
      data: {
        attemptId: (await attemptOf(order.orderId)).id,
        amount: 50,
        idempotencyKey: `guards-line:${order.orderId}`,
        reason: 'OTHER',
        lines: { create: { orderItemId: order.itemIds[0], quantity: 1, amount: 50 } },
      },
      include: { lines: true },
    });

    expect(await refusalMessage(prisma.refundLine.delete({ where: { id: refund.lines[0].id } }))).toMatch(
      /Rows in "RefundLine" are financial records and cannot be deleted/,
    );
  });

  itWhereGuarded('links a refund payout to a remittance once, and changes nothing else of it', async () => {
    const refund = await prisma.refund.create({
      data: {
        attemptId: (await attemptOf(order.orderId)).id,
        amount: 10,
        idempotencyKey: `guards-payout:${order.orderId}`,
        reason: 'OTHER',
      },
    });
    const payout = await prisma.cashRefundPayout.create({
      data: { refundId: refund.id, paidOutById: 'seed_admin', amount: 10, currency: 'GHS' },
    });
    const remittance = await prisma.cashRemittance.create({
      data: {
        riderId: 'seed_admin',
        receivedById: 'seed_super_admin',
        amount: 0,
        expectedAmount: 0,
        discrepancy: 0,
        currency: 'GHS',
        receivedAt: new Date(),
      },
    });
    const unremitted = /only an unremitted payout can be linked to a remittance/;

    expect(
      await refusalMessage(prisma.cashRefundPayout.update({ where: { id: payout.id }, data: { amount: 5 } })),
    ).toMatch(unremitted);
    await prisma.cashRefundPayout.update({ where: { id: payout.id }, data: { remittanceId: remittance.id } });
    expect(
      await refusalMessage(prisma.cashRefundPayout.update({ where: { id: payout.id }, data: { remittanceId: null } })),
    ).toMatch(unremitted);
    expect(await prisma.cashRefundPayout.findUniqueOrThrow({ where: { id: payout.id } })).toMatchObject({
      remittanceId: remittance.id,
    });
  });

  itWhereGuarded('keeps the notes and history of a dispute append-only', async () => {
    const dispute = await prisma.dispute.create({
      data: {
        attemptId: (await attemptOf(order.orderId)).id,
        orderId: order.orderId,
        provider: 'PAYSTACK',
        amount: 100,
        currency: 'GHS',
        source: 'STAFF',
        notes: { create: { authorId: 'seed_admin', body: 'Courier receipt attached' } },
        events: { create: { toStatus: 'OPEN', source: 'STAFF' } },
      },
      include: { notes: true, events: true },
    });
    const [note] = dispute.notes;
    const [event] = dispute.events;

    await expect(prisma.disputeNote.update({ where: { id: note.id }, data: { body: 'x' } })).rejects.toThrow(
      /DisputeNote is append-only: UPDATE refused/,
    );
    await expect(prisma.disputeNote.delete({ where: { id: note.id } })).rejects.toThrow(
      /DisputeNote is append-only: DELETE refused/,
    );
    await expect(prisma.disputeEvent.update({ where: { id: event.id }, data: { note: 'x' } })).rejects.toThrow(
      /DisputeEvent is append-only: UPDATE refused/,
    );
    await expect(prisma.disputeEvent.delete({ where: { id: event.id } })).rejects.toThrow(
      /DisputeEvent is append-only: DELETE refused/,
    );
  });

  itWhereGuarded("keeps a return's history append-only, and its lines within the units delivered", async () => {
    const delivered = await deliveredOrder();
    const request = await prisma.returnRequest.create({
      data: {
        orderId: delivered.orderId,
        userId: 'seed_user',
        events: { create: { to: 'REQUESTED', actorId: 'seed_user' } },
      },
      include: { events: true },
    });
    const [event] = request.events;

    await expect(prisma.returnStatusEvent.update({ where: { id: event.id }, data: { note: 'x' } })).rejects.toThrow(
      /ReturnStatusEvent is append-only: UPDATE refused/,
    );
    await expect(prisma.returnStatusEvent.delete({ where: { id: event.id } })).rejects.toThrow(
      /ReturnStatusEvent is append-only: DELETE refused/,
    );
    await expect(
      prisma.returnLine.create({
        data: { returnRequestId: request.id, orderItemId: delivered.itemIds[0], quantity: 3, reason: 'DAMAGED' },
      }),
    ).rejects.toThrow(/3 units of order line \S+ would be returned or refunded, 2 delivered/);
    await expect(
      prisma.returnLine.create({
        data: { returnRequestId: request.id, orderItemId: order.itemIds[0], quantity: 1, reason: 'DAMAGED' },
      }),
    ).rejects.toThrow(/is not on the order of return request/);
    const line = await prisma.returnLine.create({
      data: { returnRequestId: request.id, orderItemId: delivered.itemIds[0], quantity: 2, reason: 'DAMAGED' },
    });
    expect(line.quantity).toBe(2);
  });

  itWhereGuarded('names the customer of a return unless it is of a walk-in counter sale', async () => {
    await expect(prisma.returnRequest.create({ data: { orderId: order.orderId, userId: null } })).rejects.toThrow(
      /A return names its customer unless it is of a walk-in counter sale without an account/,
    );
    const request = await prisma.returnRequest.create({ data: { orderId: order.orderId, userId: 'seed_user' } });
    await expect(prisma.returnRequest.update({ where: { id: request.id }, data: { userId: null } })).rejects.toThrow(
      /A return names its customer/,
    );
  });

  itWhereGuarded('links a banner to one page at most', async () => {
    const banner = {
      title: 'Two links',
      imageUrl: 'https://res.cloudinary.com/demo/image/upload/banner.png',
      placement: 'HOME_HERO',
    };

    await expect(
      prisma.banner.create({ data: { ...banner, linkPath: '/sale', linkUrl: 'https://example.com/sale' } }),
    ).rejects.toThrow(/Banner_link_check/);
    const created = await prisma.banner.create({ data: { ...banner, linkPath: '/sale' } });
    await expect(
      prisma.banner.update({ where: { id: created.id }, data: { linkProductId: 'seed_prod1' } }),
    ).rejects.toThrow(/Banner_link_check/);
  });
});
