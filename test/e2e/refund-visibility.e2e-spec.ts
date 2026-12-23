import { INestApplication } from '@nestjs/common';
import { OrderStatus, PaymentStatus, Prisma, ReturnStatus } from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { PaystackClient } from '../../src/payment/paystack.client';
import { createTestApp } from '../helpers/app.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { signInAdmin, signInUser } from '../helpers/auth.helper';
import { resetDb, seedMinimal, seedPaymentAttempt, takeOrderNumber } from '../helpers/db.helper';

interface GqlResult {
  data?: Record<string, unknown> | null;
  errors?: { message: string; extensions: { code: string; reason?: string } }[];
}

interface QueuedRefund {
  id: string;
  orderId: string;
  status: string;
  reason: string;
}

describe('Refund and payment visibility (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userToken: string;
  let adminToken: string;
  let orderCount = 0;
  let providerRefundCount = 0;

  const paystack = {
    createRefund: jest.fn(async () => {
      providerRefundCount += 1;
      return { id: `rfv_${providerRefundCount}`, status: 'processed' };
    }),
    fetchRefund: jest.fn(),
    verifyTransaction: jest.fn(async (reference: string) => ({
      reference,
      status: 'success',
      amount: 10000,
      currency: 'GHS',
    })),
  };

  const gql = async (query: string, token = adminToken, variables?: Record<string, unknown>): Promise<GqlResult> =>
    (await gqlRequest(app, query, variables, token).expect(200)).body;

  const createOrder = async (data: Partial<Prisma.OrderUncheckedCreateInput> = {}): Promise<string> => {
    orderCount += 1;
    const order = await prisma.order.create({
      data: {
        orderNumber: await takeOrderNumber(prisma),
        userId: 'seed_user',
        grandTotal: 100,
        currency: 'GHS',
        pricingVersion: 0,
        contactEmail: 'user@example.com',
        contactPhone: `+23324460${String(orderCount).padStart(4, '0')}`,
        ...data,
      },
    });
    return order.id;
  };

  const awaitingStaffEvents = (orderId: string) =>
    prisma.outboxEvent.findMany({ where: { type: 'refund.awaiting_staff.v1', aggregateId: orderId } });
  const refundQueue = async (): Promise<QueuedRefund[]> => {
    const res = await gql('query { refundQueue { id orderId status reason } }');
    expect(res.errors).toBeUndefined();
    return res.data!.refundQueue as QueuedRefund[];
  };

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp((builder) => builder.overrideProvider(PaystackClient).useValue(paystack)));
    await resetDb(prisma);
    await seedMinimal(prisma);
    userToken = await signInUser(app);
    adminToken = await signInAdmin(app);
  });

  beforeEach(() => jest.clearAllMocks());

  afterAll(async () => {
    await resetDb(prisma);
    await app.close();
  });

  describe('the refund of a late payment is announced to staff (UAT-079)', () => {
    it('records one staff alert and lists the refund in the queue until it is sent', async () => {
      const orderId = await createOrder();
      const { reference } = await seedPaymentAttempt(prisma, { orderId, status: PaymentStatus.PENDING });
      await gql(`mutation { cancelOrder(orderId: "${orderId}") { id } }`, userToken);
      const verify = () =>
        gql(`mutation { verifyPayment(verifyPaymentInput: { reference: "${reference}" }) { id } }`, userToken);

      await verify();
      await verify();

      const refund = await prisma.refund.findFirstOrThrow({ where: { attempt: { intent: { orderId } } } });
      const events = await awaitingStaffEvents(orderId);
      expect(events).toHaveLength(1);
      expect(events[0].payload).toEqual({ orderId, refundId: refund.id });
      expect(await refundQueue()).toContainEqual({
        id: refund.id,
        orderId,
        status: 'PENDING',
        reason: 'PAYMENT_NOT_ACCEPTED',
      });

      const sent = await gql(`mutation { processPendingRefund(refundId: "${refund.id}") { id status } }`);
      expect(sent.errors).toBeUndefined();
      expect((await refundQueue()).map((queued) => queued.id)).not.toContain(refund.id);
    });

    it("announces the refund a paid order's cancellation records", async () => {
      const orderId = await createOrder({ status: OrderStatus.CONFIRMED });
      await seedPaymentAttempt(prisma, { orderId, status: PaymentStatus.CAPTURED });

      const cancelled = await gql(`mutation { adminCancelOrder(orderId: "${orderId}") { id status } }`);

      expect(cancelled.errors).toBeUndefined();
      const refund = await prisma.refund.findFirstOrThrow({ where: { attempt: { intent: { orderId } } } });
      expect(refund).toMatchObject({ status: 'PENDING', reason: 'ORDER_CANCELLED' });
      expect((await awaitingStaffEvents(orderId)).map((event) => event.payload)).toEqual([
        { orderId, refundId: refund.id },
      ]);
      expect((await refundQueue()).map((queued) => queued.id)).toContain(refund.id);
    });

    it('is staff only', async () => {
      const asCustomer = await gql('query { refundQueue { id } }', userToken);

      expect(asCustomer.errors?.[0].extensions.code).toBe('FORBIDDEN');
    });
  });

  it('shows the customer what was refunded on their payment (UAT-023)', async () => {
    const orderId = await createOrder({ status: OrderStatus.COMPLETED });
    const { paymentId } = await seedPaymentAttempt(prisma, { orderId, status: PaymentStatus.CAPTURED });
    for (const [amount, key] of [
      ['20.00', 'visibility-partial-1'],
      ['39.00', 'visibility-partial-2'],
    ]) {
      const res = await gql(
        `mutation ($input: RefundOrderInput!) { refundOrder(input: $input) { id status } }`,
        adminToken,
        {
          input: { orderId, amount, reason: 'PRICE_ADJUSTMENT', idempotencyKey: key },
        },
      );
      expect(res.errors).toBeUndefined();
    }

    const res = await gql(
      'query { getMyPayments { id status refundedAmount { amount currency } refunds { amount { amount } status reasonLabel } } }',
      userToken,
    );

    expect(res.errors).toBeUndefined();
    const payment = (res.data!.getMyPayments as { id: string }[]).find((p) => p.id === paymentId);
    expect(payment).toEqual({
      id: paymentId,
      status: 'CAPTURED',
      refundedAmount: { amount: '59.00', currency: 'GHS' },
      refunds: [
        { amount: { amount: '20.00' }, status: 'REFUNDED', reasonLabel: 'Price adjustment' },
        { amount: { amount: '39.00' }, status: 'REFUNDED', reasonLabel: 'Price adjustment' },
      ],
    });
  });

  it('shows the customer the refund on their return (UAT-008)', async () => {
    const orderId = await createOrder({ status: OrderStatus.COMPLETED });
    await seedPaymentAttempt(prisma, { orderId, status: PaymentStatus.CAPTURED });
    const returnRequest = await prisma.returnRequest.create({
      data: {
        orderId,
        userId: 'seed_user',
        reason: 'Arrived damaged',
        status: ReturnStatus.APPROVED,
        refundAmount: 40,
      },
    });
    const refunded = await gql(
      `mutation { refundReturn(input: { returnRequestId: "${returnRequest.id}" }) { id status } }`,
    );
    expect(refunded.errors).toBeUndefined();

    const res = await gql(
      'query { myReturns(first: 50) { nodes { id refund { amount { amount } status reasonLabel createdAt } } } }',
      userToken,
    );

    expect(res.errors).toBeUndefined();
    const nodes = (res.data!.myReturns as { nodes: { id: string; refund: unknown }[] }).nodes;
    expect(nodes.find((node) => node.id === returnRequest.id)?.refund).toEqual({
      amount: { amount: '40.00' },
      status: 'REFUNDED',
      reasonLabel: 'Returned items',
      createdAt: expect.any(String),
    });
  });

  describe("staff read an order's payment attempts (UAT-004)", () => {
    const ORDER_PAYMENTS = (orderId: string) =>
      `query { orderPayments(orderId: "${orderId}") { id orderId status amount { amount } transactionId } }`;

    it("lists a guest order's attempts, oldest first", async () => {
      const orderId = await createOrder({
        userId: null,
        contactEmail: null,
        contactName: 'Ama Guest',
        guestPhone: '+233244699001',
        guestPhoneVerifiedAt: new Date(),
      });
      const failed = await seedPaymentAttempt(prisma, { orderId, status: PaymentStatus.FAILED, reference: 'g-1' });
      const captured = await seedPaymentAttempt(prisma, { orderId, status: PaymentStatus.CAPTURED, reference: 'g-2' });

      const res = await gql(ORDER_PAYMENTS(orderId));

      expect(res.errors).toBeUndefined();
      expect(res.data!.orderPayments).toEqual([
        { id: failed.paymentId, orderId, status: 'FAILED', amount: { amount: '100.00' }, transactionId: 'g-1' },
        { id: captured.paymentId, orderId, status: 'CAPTURED', amount: { amount: '100.00' }, transactionId: 'g-2' },
      ]);
    });

    it('answers an unknown order NOT_FOUND, an order without attempts an empty list (UAT-088)', async () => {
      const res = await gql(ORDER_PAYMENTS('no-such-order'));

      expect(res.data).toBeNull();
      expect(res.errors?.[0].extensions).toMatchObject({ code: 'NOT_FOUND', reason: 'ORDER_NOT_FOUND' });
      expect((await gql(ORDER_PAYMENTS(await createOrder()))).data!.orderPayments).toEqual([]);
    });

    it('names the provider and the channel as enums (UAT-087)', async () => {
      const orderId = await createOrder();
      await seedPaymentAttempt(prisma, { orderId, status: PaymentStatus.CAPTURED, reference: 'enum-1' });

      const res = await gql(`query { orderPayments(orderId: "${orderId}") { provider paymentMethod } }`);

      expect(res.errors).toBeUndefined();
      expect(res.data!.orderPayments).toEqual([{ provider: 'PAYSTACK', paymentMethod: 'CARD' }]);
    });

    it('is staff only', async () => {
      const orderId = await createOrder();

      const res = await gql(ORDER_PAYMENTS(orderId), userToken);

      expect(res.errors?.[0].extensions.code).toBe('FORBIDDEN');
    });
  });
});
