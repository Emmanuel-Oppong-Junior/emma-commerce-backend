import { INestApplication, INestApplicationContext } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import { NotificationChannel, OrderStatus, ShipmentStatus } from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { EmailService } from '../../src/notifications/email/email.service';
import { SMS_PROVIDER } from '../../src/notifications/sms/sms-provider.port';
import { OrdersService } from '../../src/order/order.service';
import { ShipmentsService } from '../../src/order/shipments.service';
import { ReturnsService } from '../../src/returns/returns.service';
import { ProductQuestionsService } from '../../src/product-questions/product-questions.service';
import { ReviewService } from '../../src/review/review.service';
import { UsersService } from '../../src/users/users.service';
import { LoyaltyExpiryTask } from '../../src/loyalty/loyalty-expiry.task';
import { OutboxService } from '../../src/outbox/outbox.service';
import { createTestApp } from '../helpers/app.helper';
import { clearQueues, createTestWorker } from '../helpers/worker.helper';
import { createRider, resetDb, seedMinimal, takeOrderNumber } from '../helpers/db.helper';
import { seedDeliveredOrder } from '../helpers/returns.helper';

const USER_EMAIL = 'user@example.com';
const DAY_MS = 24 * 60 * 60 * 1000;

async function waitUntil(condition: () => Promise<boolean> | boolean, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for the condition');
    await sleep(100);
  }
}

// P10-K.3 (UAT-081, UAT-047): the events a shop tells its customers and staff about, through outbox, queue and
// dispatcher. EmailService and the SMS provider are the fakes; the Notification rows are the record.
describe('Customer and staff messages (P10-K.3, e2e)', () => {
  let app: INestApplication;
  let worker: INestApplicationContext;
  let prisma: PrismaService;

  const sms = { send: jest.fn(async () => ({ messageId: 'sms-1' })) };
  const emails = jest.fn(async () => ({ messageId: 'em-1' }));
  const emailsTo = (to: string) =>
    (emails.mock.calls as unknown as [string, { subject: string; text: string }][])
      .filter(([address]) => address === to)
      .map(([, content]) => content);

  const rowsFor = (template: string, where: object = {}) =>
    prisma.notification.findMany({ where: { templateKey: template, ...where }, orderBy: { createdAt: 'asc' } });
  const waitForRows = (template: string, count: number, where: object = {}) =>
    waitUntil(async () => (await rowsFor(template, where)).filter((row) => row.status === 'SENT').length >= count);

  const createOrder = async (data: { status: OrderStatus; createdAt?: Date; fulfillmentType?: 'DELIVERY' }) =>
    prisma.order.create({
      data: {
        orderNumber: await takeOrderNumber(prisma),
        userId: 'seed_user',
        grandTotal: 120,
        currency: 'GHS',
        pricingVersion: 0,
        paymentMethod: 'ONLINE',
        contactEmail: USER_EMAIL,
        contactPhone: '+233244500001',
        ...data,
      },
    });

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    worker = await createTestWorker((builder) => builder.overrideProvider(SMS_PROVIDER).useValue(sms));
    jest.spyOn(worker.get(EmailService), 'send').mockImplementation(emails);
    await clearQueues(worker);
    await resetDb(prisma);
    await seedMinimal(prisma);
  });

  afterAll(async () => {
    await clearQueues(worker);
    await resetDb(prisma);
    await worker.close();
    await app.close();
  });

  describe('orders (UAT-081)', () => {
    it('tells the customer their order was cancelled, by email and in the feed', async () => {
      const order = await createOrder({ status: OrderStatus.PLACED });

      await app.get(OrdersService).adminCancelOrder(order.id, 'seed_admin', 'Out of stock at the supplier');

      await waitForRows('order.cancelled', 2, { userId: 'seed_user' });
      const rows = await rowsFor('order.cancelled', { userId: 'seed_user' });
      expect(rows.map((row) => row.channel).sort()).toEqual([NotificationChannel.EMAIL, NotificationChannel.IN_APP]);
      const [mail] = emailsTo(USER_EMAIL).filter((content) => content.subject.includes(`#${order.orderNumber}`));
      expect(mail.subject).toBe(`Your order #${order.orderNumber} was cancelled`);
      expect(mail.text).toContain('You have not been charged');
      // The staff reason is internal (UAT-073).
      expect(mail.text).not.toContain('supplier');
    });

    it('tells the customer an unpaid order expired', async () => {
      const order = await createOrder({
        status: OrderStatus.PLACED,
        createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
      });

      await app.get(OrdersService).expireAbandonedOrders(1);

      await waitForRows('order.expired', 2, { userId: 'seed_user' });
      expect(emailsTo(USER_EMAIL).map((content) => content.subject)).toContain(
        `Your order #${order.orderNumber} has expired`,
      );
    });
  });

  it('tells the customer of a failed delivery attempt by SMS, email and feed, without the rider’s note (UAT-047)', async () => {
    const order = await createOrder({ status: OrderStatus.IN_FULFILMENT, fulfillmentType: 'DELIVERY' });
    const shipment = await prisma.shipment.create({
      data: { orderId: order.id, status: ShipmentStatus.OUT_FOR_DELIVERY, dispatchedAt: new Date() },
    });

    await app
      .get(ShipmentsService)
      .updateShipmentStatus(shipment.id, ShipmentStatus.FAILED_DELIVERY, 'seed_admin', 'gate locked, dog');

    await waitForRows('shipment.delivery_failed', 3);
    const texts = (sms.send.mock.calls as unknown as [string, string][]).map(([, text]) => text);
    expect(texts.find((text) => text.includes(`#${order.orderNumber}`))).toContain('could not deliver');
    expect(emailsTo(USER_EMAIL).map((content) => content.subject)).toContain(
      `We could not deliver your order #${order.orderNumber}`,
    );
    // The staff alert (P11-O.2) carries the rider's note on purpose; the customer's messages never do.
    expect(JSON.stringify([texts, emailsTo(USER_EMAIL)])).not.toContain('dog');
  });

  it('tells the customer a return was not accepted, with the reason given to them (UAT-081)', async () => {
    const { orderId } = await seedDeliveredOrder(prisma, {
      lines: [{ productId: 'seed_prod1', variantId: 'seed_var1', quantity: 1, unitPrice: 50 }],
    });
    const request = await prisma.returnRequest.create({ data: { orderId, userId: 'seed_user' } });

    await app.get(ReturnsService).rejectReturn(request.id, 'The seal is broken', 'internal: used', 'seed_admin');

    await waitForRows('return.status_changed', 2, { userId: 'seed_user' });
    const feed = (await rowsFor('return.status_changed', { refId: orderId, channel: NotificationChannel.IN_APP }))[0];
    expect(feed.title).toBe('Return not accepted');
    expect(feed.body).toContain('Reason: The seal is broken');
    expect(feed.body).not.toContain('internal');
  });

  it('tells the asker their question was answered, once', async () => {
    const question = await prisma.productQuestion.create({
      data: { productId: 'seed_prod1', userId: 'seed_user', body: 'Is it waterproof?' },
    });
    const questions = app.get(ProductQuestionsService);

    await questions.answer('seed_admin', { questionId: question.id, answer: 'Yes, up to 30 m.' });
    await questions.answer('seed_admin', { questionId: question.id, answer: 'Yes, up to 30 metres.' });

    await waitForRows('product_question.answered', 2);
    await sleep(1_000);
    const rows = await rowsFor('product_question.answered', { refId: question.id });
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.channel === NotificationChannel.IN_APP)?.refType).toBe('ProductQuestion');
  });

  it('tells the author of a review the store replied', async () => {
    const review = await prisma.review.create({ data: { productId: 'seed_prod2', userId: 'seed_user', score: 4 } });

    await app.get(ReviewService).replyToReview('seed_admin', { reviewId: review.id, body: 'Thanks for the review!' });

    await waitForRows('review.replied', 2, { refId: review.id });
  });

  it('tells the account its password changed', async () => {
    await app.get(UsersService).changePassword('seed_user', { oldPassword: 'User@123', newPassword: 'User@1234!' });

    await waitForRows('account.security_changed', 1, { userId: 'seed_user' });
    const { tradingName } = await prisma.store.findUniqueOrThrow({ where: { singleton: true } });
    expect(emailsTo(USER_EMAIL).map((content) => content.subject)).toContain(
      `${tradingName}: your password was changed`,
    );
  });

  it('reminds a customer once of points about to expire', async () => {
    const now = new Date();
    // An earlier test in this file has already opened the account.
    await prisma.loyaltyAccount.upsert({
      where: { userId: 'seed_user' },
      create: { userId: 'seed_user', balance: 300 },
      update: { balance: { increment: 300 } },
    });
    const earn = await prisma.loyaltyTransaction.create({
      data: { userId: 'seed_user', type: 'ADJUST', points: 300, reason: 'Test credit', actorId: 'seed_admin' },
    });
    await prisma.loyaltyLot.create({
      data: {
        userId: 'seed_user',
        transactionId: earn.id,
        points: 300,
        remaining: 300,
        expiresAt: new Date(now.getTime() + 5 * DAY_MS),
      },
    });
    const task = worker.get(LoyaltyExpiryTask);

    await task.expire(now);
    await task.expire(now);

    await waitForRows('loyalty.points_expiring', 2, { userId: 'seed_user' });
    await sleep(1_000);
    expect(await rowsFor('loyalty.points_expiring', { userId: 'seed_user' })).toHaveLength(2);
    expect(emailsTo(USER_EMAIL).map((content) => content.subject)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^300 loyalty points expire on /)]),
    );
  });

  describe('staff alerts (UAT-081)', () => {
    it('alerts staff holding payment.alerts when a dispute opens', async () => {
      const { orderId } = await seedDeliveredOrder(prisma, {
        lines: [{ productId: 'seed_prod1', variantId: 'seed_var1', quantity: 1, unitPrice: 80 }],
      });
      const attempt = await prisma.paymentAttempt.findFirstOrThrow({ where: { intent: { orderId } } });
      const dispute = await prisma.dispute.create({
        data: {
          attemptId: attempt.id,
          orderId,
          provider: attempt.provider,
          amount: 80,
          currency: 'GHS',
          source: 'STAFF',
          reason: 'Customer says not received',
        },
      });
      await prisma.$transaction((tx) =>
        worker.get(OutboxService).record(tx, {
          type: 'payment.dispute_opened.v1',
          aggregateId: dispute.id,
          payload: { disputeId: dispute.id, paymentId: attempt.id, orderId, source: 'STAFF' },
        }),
      );

      await waitForRows('staff.dispute_opened', 4);
      const recipients = new Set((await rowsFor('staff.dispute_opened')).map((row) => row.userId));
      expect(recipients).toEqual(new Set(['seed_admin', 'seed_super_admin']));
      expect(emailsTo('admin@example.com').map((content) => content.subject)).toEqual(
        expect.arrayContaining([expect.stringMatching(/^Dispute opened on order #/)]),
      );
    });

    it('alerts staff when a rider hands in less cash than collected, not when it is over', async () => {
      await createRider(prisma, 'rider_short');
      const remittance = (discrepancy: number) =>
        prisma.cashRemittance.create({
          data: {
            riderId: 'rider_short',
            receivedById: 'seed_admin',
            amount: 100 + discrepancy,
            expectedAmount: 100,
            discrepancy,
            currency: 'GHS',
            note: 'counted twice',
            receivedAt: new Date(),
          },
        });
      const short = await remittance(-20);
      const over = await remittance(5);
      await prisma.$transaction(async (tx) => {
        const outbox = worker.get(OutboxService);
        await outbox.record(tx, {
          type: 'cod.remittance_discrepancy.v1',
          aggregateId: short.id,
          payload: { remittanceId: short.id, riderId: 'rider_short', kind: 'SHORT' },
        });
        await outbox.record(tx, {
          type: 'cod.remittance_discrepancy.v1',
          aggregateId: over.id,
          payload: { remittanceId: over.id, riderId: 'rider_short', kind: 'OVER' },
        });
      });

      await waitForRows('staff.remittance_short', 4);
      await sleep(1_000);
      const rows = await rowsFor('staff.remittance_short');
      expect(rows).toHaveLength(4);
      expect(rows.every((row) => row.refId === short.id)).toBe(true);
      const [mail] = emailsTo('admin@example.com').filter((content) => content.subject.startsWith('Cash short'));
      expect(mail.text).toContain('GHS 20.00 less cash');
    });
  });
});
