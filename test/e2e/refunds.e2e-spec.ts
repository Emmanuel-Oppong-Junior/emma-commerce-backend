import { GatewayTimeoutException, INestApplication } from '@nestjs/common';
import { createHmac } from 'crypto';
import * as request from 'supertest';
import { OrderStatus, PaymentStatus, ReturnStatus } from '../../src/generated/prisma/client';
import { Decimal } from '@prisma/client/runtime/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { PaystackClient, PaystackRequestRejected } from '../../src/payment/paystack.client';
import { PaymentWebhookService } from '../../src/payment/payment-webhook.service';
import { RefundsService } from '../../src/returns/refunds.service';
import { createTestApp } from '../helpers/app.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { signInAdmin, signInUser } from '../helpers/auth.helper';
import { resetDb, seedMinimal, seedPaymentAttempt, takeOrderNumber } from '../helpers/db.helper';
import { seedDeliveredOrder } from '../helpers/returns.helper';

interface GqlResult {
  data?: Record<string, { id?: string; status: string } | null> | null;
  errors?: { message: string; extensions: { code: string } }[];
}

describe('Refunds (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userToken: string;
  let adminToken: string;
  let orderCount = 0;
  let providerRefundCount = 0;

  const paystack = {
    createRefund: jest.fn(),
    fetchRefund: jest.fn(),
    verifyTransaction: jest.fn(async (reference: string) => ({
      reference,
      status: 'success',
      amount: 10000,
      currency: 'GHS',
    })),
  };
  const acceptRefunds = (delayMs = 0) =>
    paystack.createRefund.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      providerRefundCount += 1;
      return { id: `rf_${providerRefundCount}`, status: 'pending' };
    });

  const gql = async (query: string, token = adminToken): Promise<GqlResult> =>
    (await gqlRequest(app, query, undefined, token).expect(200)).body;
  const processRefund = (returnRequestId: string) =>
    gql(`mutation { refundReturn(input: { returnRequestId: "${returnRequestId}" }) { id status } }`);
  const processPendingRefund = (refundId: string, token = adminToken) =>
    gql(`mutation { processPendingRefund(refundId: "${refundId}") { id status } }`, token);
  const codeOf = (result: GqlResult) => result.errors?.[0]?.extensions.code;
  const settleRefund = (refundId: string, outcome: string, reason: string, token = adminToken) =>
    gql(
      `mutation { settleRefund(input: { refundId: "${refundId}", outcome: ${outcome}, reason: "${reason}" }) { id status providerRef failureReason } }`,
      token,
    );
  const refundSentEvents = (orderId: string) =>
    prisma.outboxEvent.count({ where: { type: 'refund.succeeded.v1', aggregateId: orderId } });

  // Paystack's refund webhook as it arrives (refund.pending/processed/failed), stored by the API and processed the way
  // the worker's job does it (no worker runs here).
  const paystackReports = async (providerRefundId: string, status: string, reference: string, amount: number) => {
    const body = {
      event: `refund.${status}`,
      data: {
        id: providerRefundId,
        amount,
        status,
        currency: 'GHS',
        reference: `paystack-${providerRefundId}`,
        transaction_reference: reference,
        customer: { email: 'user@example.com' },
      },
    };
    const signature = createHmac('sha512', process.env.PAYSTACK_SECRET_KEY!).update(JSON.stringify(body)).digest('hex');
    await request(app.getHttpServer())
      .post('/payment/webhook')
      .set('x-paystack-signature', signature)
      .send(body)
      .expect(200);
    const stored = await prisma.webhookEvent.findFirstOrThrow({
      where: { eventKey: `refund.${status}:id:${providerRefundId}` },
    });
    await app.get(PaymentWebhookService).processStoredEvent(stored.id);
  };

  const createOrder = async (status: OrderStatus = OrderStatus.COMPLETED): Promise<string> => {
    orderCount += 1;
    const order = await prisma.order.create({
      data: {
        orderNumber: await takeOrderNumber(prisma),
        userId: 'seed_user',
        grandTotal: 100,
        currency: 'GHS',
        pricingVersion: 0,
        status,
        contactEmail: 'user@example.com',
        contactPhone: `+23324430${String(orderCount).padStart(4, '0')}`,
      },
    });
    return order.id;
  };

  /** A delivered order paid GHS 100 through Paystack with a return request in the given state. */
  const paidReturn = async (
    status: ReturnStatus = ReturnStatus.APPROVED,
    refundAmount: Decimal.Value | null = 100,
  ): Promise<{ orderId: string; returnId: string; reference: string }> => {
    const orderId = await createOrder();
    const { reference } = await seedPaymentAttempt(prisma, { orderId, status: PaymentStatus.CAPTURED });
    const returnRequest = await prisma.returnRequest.create({
      data: { orderId, userId: 'seed_user', reason: 'Arrived damaged', status, refundAmount },
    });
    return { orderId, returnId: returnRequest.id, reference };
  };

  const refundsOf = (orderId: string) =>
    prisma.refund.findMany({ where: { attempt: { intent: { orderId } } }, orderBy: { createdAt: 'asc' } });
  const returnStatusOf = async (returnId: string) =>
    (await prisma.returnRequest.findUniqueOrThrow({ where: { id: returnId } })).status;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp((builder) => builder.overrideProvider(PaystackClient).useValue(paystack)));
    await resetDb(prisma);
    await seedMinimal(prisma);
    userToken = await signInUser(app);
    adminToken = await signInAdmin(app);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    acceptRefunds();
  });

  afterAll(async () => {
    await resetDb(prisma);
    await app.close();
  });

  it('sends one Paystack refund for two concurrent processRefund calls and records its provider id', async () => {
    const { orderId, returnId, reference } = await paidReturn();
    acceptRefunds(300);

    const results = await Promise.all([processRefund(returnId), processRefund(returnId)]);

    const succeeded = results.filter((r) => !r.errors);
    expect(succeeded).toHaveLength(1);
    expect(succeeded[0].data?.refundReturn?.status).toBe('REFUND_PENDING');
    expect(codeOf(results.find((r) => r.errors)!)).toBe('CONFLICT');
    expect(paystack.createRefund).toHaveBeenCalledTimes(1);
    expect(paystack.createRefund).toHaveBeenCalledWith({ transaction: reference, amount: 10000 });
    const refunds = await refundsOf(orderId);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      status: 'SENDING',
      returnRequestId: returnId,
      idempotencyKey: `return:${returnId}`,
      providerRef: expect.stringMatching(/^rf_\d+$/),
      providerStatus: 'pending',
    });

    const again = await processRefund(returnId);
    expect(codeOf(again)).toBe('CONFLICT');
    expect(paystack.createRefund).toHaveBeenCalledTimes(1);
  });

  describe('a Paystack refund follows what Paystack reports (UAT-024)', () => {
    it('stays SENDING while Paystack has it pending and becomes PROCESSED, with the customer told once, on refund.processed', async () => {
      const { orderId, returnId, reference } = await paidReturn();
      await processRefund(returnId);
      const [sent] = await refundsOf(orderId);
      const intentOf = async () => (await prisma.paymentIntent.findUniqueOrThrow({ where: { orderId } })).status;

      await paystackReports(sent.providerRef!, 'pending', reference, 10000);

      expect((await refundsOf(orderId))[0].status).toBe('SENDING');
      expect(await returnStatusOf(returnId)).toBe('REFUND_PENDING');
      expect(await intentOf()).toBe('CAPTURED');
      expect(await refundSentEvents(orderId)).toBe(0);

      await paystackReports(sent.providerRef!, 'processed', reference, 10000);
      await paystackReports(sent.providerRef!, 'processed', reference, 10000);

      expect((await refundsOf(orderId))[0]).toMatchObject({ status: 'PROCESSED', providerStatus: 'processed' });
      expect(await returnStatusOf(returnId)).toBe('REFUNDED');
      expect(await intentOf()).toBe('REFUNDED');
      expect(await refundSentEvents(orderId)).toBe(1);
    });

    it('becomes FAILED on refund.failed, tells nobody, and can be sent again', async () => {
      const { orderId, returnId, reference } = await paidReturn();
      await processRefund(returnId);
      const [sent] = await refundsOf(orderId);

      await paystackReports(sent.providerRef!, 'failed', reference, 10000);

      const [failed] = await refundsOf(orderId);
      expect(failed).toMatchObject({ status: 'FAILED', providerRef: null });
      expect(failed.failureReason).toMatch(/reported the refund failed/);
      expect(await returnStatusOf(returnId)).toBe('REFUND_PENDING');
      expect(await refundSentEvents(orderId)).toBe(0);

      const resent = await processPendingRefund(failed.id);
      expect(resent.data?.processPendingRefund?.status).toBe('SENDING');
      expect(paystack.createRefund).toHaveBeenCalledTimes(2);
    });

    it('is settled by the payment sweep when Paystack reports it processed and the webhook never came', async () => {
      const { orderId, returnId } = await paidReturn();
      await processRefund(returnId);
      const [sent] = await refundsOf(orderId);
      paystack.fetchRefund.mockResolvedValue({ id: sent.providerRef, status: 'processed' });

      const early = await app.get(RefundsService).reconcileSending(new Date());
      const later = await app.get(RefundsService).reconcileSending(new Date(Date.now() + 31 * 60 * 1000));

      expect(early.checked).toBe(0);
      expect(later).toMatchObject({ processed: 1 });
      expect(paystack.fetchRefund).toHaveBeenCalledWith(sent.providerRef);
      expect((await refundsOf(orderId))[0].status).toBe('PROCESSED');
      expect(await returnStatusOf(returnId)).toBe('REFUNDED');
    });
  });

  it('marks a refund Paystack refused as FAILED, keeps the return REFUND_PENDING, and a retry succeeds once', async () => {
    const { orderId, returnId } = await paidReturn(ReturnStatus.APPROVED, '40.50');
    paystack.createRefund.mockRejectedValueOnce(
      new PaystackRequestRejected('Paystack refund failed with HTTP 400: Refund processor unavailable'),
    );

    const refused = await processRefund(returnId);

    expect(codeOf(refused)).toBe('BAD_REQUEST');
    expect(refused.errors?.[0].message).toMatch(/Nothing was refunded/);
    const [failed] = await refundsOf(orderId);
    expect(failed).toMatchObject({ status: 'FAILED', providerRef: null });
    expect(failed.failureReason).toMatch(/Refund processor unavailable/);
    expect(await returnStatusOf(returnId)).toBe('REFUND_PENDING');

    const retried = await processRefund(returnId);
    const retriedAgain = await processRefund(returnId);

    expect(retried.errors).toBeUndefined();
    expect(retried.data?.refundReturn?.status).toBe('REFUND_PENDING');
    expect(codeOf(retriedAgain)).toBe('CONFLICT');
    expect(paystack.createRefund).toHaveBeenCalledTimes(2);
    expect(paystack.createRefund).toHaveBeenLastCalledWith(expect.objectContaining({ amount: 4050 }));
    const refunds = await refundsOf(orderId);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({ id: failed.id, status: 'SENDING', failureReason: null });
  });

  it('leaves a refund with an unknown outcome SENDING and refuses to send it again', async () => {
    const { orderId, returnId } = await paidReturn();
    paystack.createRefund.mockRejectedValueOnce(new GatewayTimeoutException('Paystack refund did not answer'));

    const timedOut = await processRefund(returnId);
    const retried = await processRefund(returnId);
    const [refund] = await refundsOf(orderId);
    const viaAdmin = await processPendingRefund(refund.id);

    expect(timedOut.errors).toBeDefined();
    expect(codeOf(retried)).toBe('CONFLICT');
    expect(codeOf(viaAdmin)).toBe('CONFLICT');
    expect(paystack.createRefund).toHaveBeenCalledTimes(1);
    expect(refund).toMatchObject({ status: 'SENDING' });
    expect(refund.failureReason).toMatch(/^Outcome unknown/);
    expect(await returnStatusOf(returnId)).toBe('REFUND_PENDING');
  });

  it('lets staff settle a refund whose outcome is unknown after checking Paystack, audited with the reason (UAT-077)', async () => {
    const { orderId, returnId } = await paidReturn();
    paystack.createRefund.mockRejectedValueOnce(new GatewayTimeoutException('Paystack refund did not answer'));
    await processRefund(returnId);
    const [refund] = await refundsOf(orderId);

    const asCustomer = await settleRefund(refund.id, 'PROCESSED', 'checked', userToken);
    const settled = await settleRefund(refund.id, 'PROCESSED', 'Paystack dashboard shows it processed');
    const twice = await settleRefund(refund.id, 'FAILED', 'changed my mind');

    expect(codeOf(asCustomer)).toBe('FORBIDDEN');
    expect(settled.errors).toBeUndefined();
    expect(settled.data?.settleRefund?.status).toBe('PROCESSED');
    expect(codeOf(twice)).toBe('CONFLICT');
    expect(await returnStatusOf(returnId)).toBe('REFUNDED');
    expect(await refundSentEvents(orderId)).toBe(1);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entity: 'Refund', entityId: refund.id, action: 'REFUND' },
    });
    expect(audit.details).toMatchObject({ source: 'STAFF', reason: 'Paystack dashboard shows it processed' });
  });

  it("matches Paystack's refund.processed to a refund whose send lost its answer", async () => {
    const { orderId, returnId, reference } = await paidReturn();
    paystack.createRefund.mockRejectedValueOnce(new GatewayTimeoutException('Paystack refund did not answer'));
    await processRefund(returnId);

    await paystackReports('rf_lost_answer', 'processed', reference, 10000);

    expect((await refundsOf(orderId))[0]).toMatchObject({ status: 'PROCESSED', providerRef: 'rf_lost_answer' });
    expect(await returnStatusOf(returnId)).toBe('REFUNDED');
  });

  it('rejects a refund above the captured amount without calling Paystack or claiming the return', async () => {
    const { orderId, returnId } = await paidReturn(ReturnStatus.APPROVED, '100.01');

    const result = await processRefund(returnId);

    expect(codeOf(result)).toBe('BAD_REQUEST');
    expect(result.errors?.[0].message).toMatch(/exceeds the 100\.00 GHS still refundable/);
    expect(paystack.createRefund).not.toHaveBeenCalled();
    expect(await refundsOf(orderId)).toHaveLength(0);
    expect(await returnStatusOf(returnId)).toBe('APPROVED');
  });

  it('sends a queued auto-refund once, and then caps a return refund on the same payment', async () => {
    const orderId = await createOrder(OrderStatus.PLACED);
    const { reference } = await seedPaymentAttempt(prisma, { orderId, status: PaymentStatus.PENDING });
    await gql(`mutation { cancelOrder(orderId: "${orderId}") { id } }`, userToken);
    await gql(`mutation { verifyPayment(verifyPaymentInput: { reference: "${reference}" }) { id } }`, userToken);
    const [autoRefund] = await refundsOf(orderId);
    expect(autoRefund).toMatchObject({ status: 'PENDING', returnRequestId: null });

    const [sent, repeated] = [await processPendingRefund(autoRefund.id), await processPendingRefund(autoRefund.id)];

    expect(sent.errors).toBeUndefined();
    expect(sent.data?.processPendingRefund?.status).toBe('SENDING');
    expect(codeOf(repeated)).toBe('CONFLICT');
    expect(paystack.createRefund).toHaveBeenCalledTimes(1);
    expect(paystack.createRefund).toHaveBeenCalledWith({ transaction: reference, amount: 10000 });
    const orderStatusOf = async () => (await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status;
    expect(await orderStatusOf()).toBe(OrderStatus.PAYMENT_REVIEW);
    const [{ providerRef }] = await refundsOf(orderId);
    await paystackReports(providerRef!, 'processed', reference, 10000);
    expect(await orderStatusOf()).toBe(OrderStatus.CANCELLED);

    const systemReturn = await prisma.returnRequest.create({
      data: {
        orderId,
        userId: 'seed_user',
        reason: 'Order cancelled after payment',
        status: ReturnStatus.APPROVED,
        refundAmount: 50,
      },
    });
    const capped = await processRefund(systemReturn.id);

    expect(codeOf(capped)).toBe('BAD_REQUEST');
    expect(capped.errors?.[0].message).toMatch(/exceeds the 0\.00 GHS still refundable/);
    expect(paystack.createRefund).toHaveBeenCalledTimes(1);
    expect(await refundsOf(orderId)).toHaveLength(1);
    expect(await returnStatusOf(systemReturn.id)).toBe('APPROVED');
    const audit = await prisma.auditLog.findMany({ where: { entity: 'Refund', entityId: autoRefund.id } });
    expect(audit.map((row) => row.action).sort()).toEqual(['REFUND', 'STATUS_CHANGE']);
  });

  it('tells the customer of a payment that arrived after cancellation and shows it awaiting refund, then refunded (UAT-135)', async () => {
    const orderId = await createOrder(OrderStatus.PLACED);
    const { reference } = await seedPaymentAttempt(prisma, { orderId, status: PaymentStatus.PENDING });
    await gql(`mutation { cancelOrder(orderId: "${orderId}") { id } }`, userToken);
    await gql(`mutation { verifyPayment(verifyPaymentInput: { reference: "${reference}" }) { id } }`, userToken);
    const customerView = async () =>
      (await gql(`query { order(orderId: "${orderId}") { status paymentStatus refunds { status } } }`, userToken)).data
        ?.order;

    const late = await prisma.outboxEvent.findMany({
      where: { type: 'payment.received_after_close.v1', aggregateId: orderId },
    });
    expect(late).toHaveLength(1);
    expect(late[0].payload).toMatchObject({ orderId, amount: '100.00', closedAs: 'CANCELLED' });
    expect(await customerView()).toEqual({
      status: 'PAYMENT_REVIEW',
      paymentStatus: 'AWAITING_REFUND',
      refunds: [{ status: 'PENDING' }],
    });

    const [autoRefund] = await refundsOf(orderId);
    await processPendingRefund(autoRefund.id);
    const [{ providerRef }] = await refundsOf(orderId);
    await paystackReports(providerRef!, 'processed', reference, 10000);

    expect(await customerView()).toEqual({
      status: 'CANCELLED',
      paymentStatus: 'REFUNDED',
      refunds: [{ status: 'REFUNDED' }],
    });
    expect(await refundSentEvents(orderId)).toBe(1);
  });

  it('lets only admins send pending refunds and list refunds', async () => {
    const asUser = await processPendingRefund('any-refund', userToken);
    const listed = await gql('query { refunds(status: PROCESSED) { id status providerRef } }');

    expect(codeOf(asUser)).toBe('FORBIDDEN');
    expect(listed.errors).toBeUndefined();
    expect((listed.data?.refunds as unknown as { status: string }[]).every((r) => r.status === 'PROCESSED')).toBe(true);
  });

  it('applies only one of a concurrent approve and reject', async () => {
    const { orderId, itemIds } = await seedDeliveredOrder(prisma, {
      lines: [{ productId: 'seed_prod1', variantId: 'seed_var1', quantity: 1, unitPrice: 100 }],
    });
    const { id: returnId } = await prisma.returnRequest.create({
      data: {
        orderId,
        userId: 'seed_user',
        status: ReturnStatus.REQUESTED,
        lines: { create: { orderItemId: itemIds[0], quantity: 1, reason: 'DAMAGED' } },
      },
    });

    const [approve, reject] = await Promise.all([
      gql(`mutation { approveReturn(input: { returnRequestId: "${returnId}" }) { status } }`),
      gql(`mutation { rejectReturn(input: { returnRequestId: "${returnId}", reason: "No" }) { status } }`),
    ]);

    const winners = [approve, reject].filter((r) => !r.errors);
    expect(winners).toHaveLength(1);
    expect(['CONFLICT', 'BAD_REQUEST']).toContain(codeOf([approve, reject].find((r) => r.errors)!));
    const final = await returnStatusOf(returnId);
    expect(final).toBe(approve.errors ? 'REJECTED' : 'APPROVED');
    const audit = await prisma.auditLog.findMany({ where: { entity: 'ReturnRequest', entityId: returnId } });
    expect(audit).toHaveLength(1);
    expect(audit[0].details).toMatchObject({ from: 'REQUESTED', to: final });
  });
});
