import { INestApplication } from '@nestjs/common';
import { PaymentStatus } from '../../src/generated/prisma/client';
import { InvoiceNumbers } from '../../src/order/receipt/invoice-numbering';
import { PaymentRepository } from '../../src/payment/payment.repository';
import { PrismaService } from '../../src/prisma/prisma.service';
import { UsersRepository } from '../../src/users/users.repository';
import { createTestApp } from '../helpers/app.helper';
import { insertCategory } from '../helpers/catalogue.helper';
import { resetDb, seedMinimal, seedPaymentAttempt, takeOrderNumber } from '../helpers/db.helper';

// What PostgreSQL's value-producing triggers do, and the application on MySQL (ADR-0018 §6): the same results on both.
describe('Work of the value triggers (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let orders = 0;

  const createOrder = async (): Promise<string> => {
    orders += 1;
    const order = await prisma.order.create({
      data: {
        orderNumber: await takeOrderNumber(prisma),
        userId: 'seed_user',
        grandTotal: 100,
        currency: 'GHS',
        pricingVersion: 0,
        contactEmail: 'user@example.com',
        contactPhone: `+23324410${String(orders).padStart(4, '0')}`,
      },
    });
    return order.id;
  };
  const invoiceOf = async (orderId: string) =>
    (await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).invoiceNumber;
  const nextNumbers = () =>
    prisma.store.findFirstOrThrow({ select: { nextInvoiceNumber: true, nextCreditNoteNumber: true } });

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    await resetDb(prisma);
    await seedMinimal(prisma);
  });

  afterAll(async () => {
    await resetDb(prisma);
    await app.close();
  });

  it('gives two rows whose names make the same slug, inserted at once, base and base-2', async () => {
    const [first, second] = await Promise.all([
      insertCategory(prisma, { name: 'Garden & Outdoor' }),
      insertCategory(prisma, { name: 'Garden and Outdoor' }),
    ]);

    expect([first.slug, second.slug].sort()).toEqual(['garden-and-outdoor', 'garden-and-outdoor-2']);
  });

  it('numbers the invoice of each order once, without gaps, when a payment of it is accepted', async () => {
    const { nextInvoiceNumber } = await nextNumbers();
    const [a, b, c] = [await createOrder(), await createOrder(), await createOrder()];

    await seedPaymentAttempt(prisma, { orderId: a, status: PaymentStatus.CAPTURED, reference: `inv-a-${a}` });
    await seedPaymentAttempt(prisma, { orderId: b, status: PaymentStatus.PENDING, reference: `inv-b-${b}` });
    await seedPaymentAttempt(prisma, { orderId: c, status: PaymentStatus.CAPTURED, reference: `inv-c-${c}` });
    await seedPaymentAttempt(prisma, { orderId: a, status: PaymentStatus.CAPTURED, reference: `inv-a2-${a}` });

    expect([await invoiceOf(a), await invoiceOf(b), await invoiceOf(c)]).toEqual([
      nextInvoiceNumber,
      null,
      nextInvoiceNumber + 1,
    ]);
    expect((await nextNumbers()).nextInvoiceNumber).toBe(nextInvoiceNumber + 2);
  });

  it('numbers no invoice for a payment under review, and numbers it once a deleted capture is restored', async () => {
    const reviewed = await createOrder();
    const { paymentId: underReview } = await seedPaymentAttempt(prisma, {
      orderId: reviewed,
      status: PaymentStatus.PENDING,
    });
    await prisma.paymentAttempt.update({
      where: { id: underReview },
      data: { status: PaymentStatus.CAPTURED, reviewReason: 'AMOUNT_MISMATCH' },
    });
    await InvoiceNumbers.numberInvoice(prisma, underReview);
    expect(await invoiceOf(reviewed)).toBeNull();

    const restored = await createOrder();
    const { paymentId } = await seedPaymentAttempt(prisma, { orderId: restored, status: PaymentStatus.PENDING });
    const payments = app.get(PaymentRepository);
    await payments.update(paymentId, { deleted: true, deletedAt: new Date() });
    await payments.update(paymentId, { status: PaymentStatus.CAPTURED });
    expect(await invoiceOf(restored)).toBeNull();

    const { nextInvoiceNumber } = await nextNumbers();
    await payments.restoreDeleted(paymentId);
    expect(await invoiceOf(restored)).toBe(nextInvoiceNumber);
  });

  it('gives concurrent accepted payments of different orders different invoice numbers', async () => {
    const ids = [await createOrder(), await createOrder(), await createOrder(), await createOrder()];

    await Promise.all(ids.map((orderId) => seedPaymentAttempt(prisma, { orderId, status: PaymentStatus.CAPTURED })));

    const numbers = await Promise.all(ids.map(invoiceOf));
    expect(new Set(numbers).size).toBe(4);
    expect(numbers.every((number) => number !== null)).toBe(true);
  });

  it('issues a credit note for a processed refund of an invoiced order only, once', async () => {
    const invoiced = await createOrder();
    const { paymentId } = await seedPaymentAttempt(prisma, { orderId: invoiced, status: PaymentStatus.CAPTURED });
    const notInvoiced = await createOrder();
    const { paymentId: pending } = await seedPaymentAttempt(prisma, {
      orderId: notInvoiced,
      status: PaymentStatus.PENDING,
    });
    const process = async (attemptId: string, key: string) => {
      const refund = await prisma.refund.create({
        data: { attemptId, amount: 10, idempotencyKey: `credit-${key}`, reason: 'OTHER' },
      });
      await prisma.refund.update({ where: { id: refund.id }, data: { status: 'PROCESSED' } });
      await InvoiceNumbers.issueCreditNote(prisma, refund.id, new Date());
      return prisma.refund.findUniqueOrThrow({ where: { id: refund.id } });
    };
    const { nextCreditNoteNumber } = await nextNumbers();

    const first = await process(paymentId, `first-${invoiced}`);
    const second = await process(paymentId, `second-${invoiced}`);
    const uninvoiced = await process(pending, `none-${notInvoiced}`);
    await InvoiceNumbers.issueCreditNote(prisma, first.id, new Date());

    expect([first.creditNoteNumber, second.creditNoteNumber, uninvoiced.creditNoteNumber]).toEqual([
      nextCreditNoteNumber,
      nextCreditNoteNumber + 1,
      null,
    ]);
    expect(first.creditNoteIssuedAt).toEqual(expect.any(Date));
    expect(uninvoiced.creditNoteIssuedAt).toBeNull();
    expect((await nextNumbers()).nextCreditNoteNumber).toBe(nextCreditNoteNumber + 2);
  });

  it('clears the verification of a changed phone number, and keeps it while the number stays', async () => {
    const users = app.get(UsersRepository);
    const verified = { phoneVerifiedAt: new Date(), phoneVerifiedNumber: '+233244555001' };
    await prisma.user.update({ where: { id: 'seed_user' }, data: { phoneNumber: '+233244555001' } });
    await prisma.user.update({ where: { id: 'seed_user' }, data: verified });
    const phoneOf = () =>
      prisma.user.findUniqueOrThrow({
        where: { id: 'seed_user' },
        select: { phoneNumber: true, phoneVerifiedAt: true, phoneVerifiedNumber: true },
      });

    await users.update('seed_user', { phoneNumber: '+233244555001', name: 'Same Number' });
    expect(await phoneOf()).toEqual({ phoneNumber: '+233244555001', ...verified });

    await users.update('seed_user', {
      phoneNumber: '+233244555002',
      phoneVerifiedAt: new Date(),
      phoneVerifiedNumber: '+233244555002',
    });
    expect(await phoneOf()).toEqual({ phoneNumber: '+233244555002', phoneVerifiedAt: null, phoneVerifiedNumber: null });
  });
});
