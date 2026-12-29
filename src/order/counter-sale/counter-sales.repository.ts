import { Injectable } from '@nestjs/common';
import {
  PaymentChannel,
  PaymentIntentStatus,
  PaymentProvider,
  PaymentStatus,
  Prisma,
} from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TransactionLocks } from '../../prisma/dialects/transaction-locks';
import { InvoiceNumbers } from '../receipt/invoice-numbering';
import { intentAllowedFrom } from '../../payment/payment-intent-status';
import { PLACEMENT_TRANSACTION } from '../placement-transaction';
import {
  CounterPayment,
  CounterPaymentMethod,
  CounterSaleLineProduct,
  mobileMoneyAttemptReference,
} from './counter-sale-rules';

type Tx = Prisma.TransactionClient;

export interface CapturedCounterPayment {
  attemptId: string;
  /** Cash only: the collection the cashier owes the till, which codCashReport and remittances count. */
  cashCollectionId: string | null;
}

/** The payment of a counter sale (P10-W.1), written with the sale. */
@Injectable()
export class CounterSalesRepository {
  constructor(private readonly prisma: PrismaService) {}

  runPlacementTransaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work, PLACEMENT_TRANSACTION);
  }

  /** Serialises the sales recorded under one (cashier-scoped) idempotency key until the transaction ends. */
  async lockSaleKey(tx: Tx, key: string): Promise<void> {
    await TransactionLocks.lock(tx, { hashtextextended: key });
  }

  /** Product name and serial tracking of the variants named, by variant id (unknown ids are left out). */
  async lineProducts(variantIds: string[]): Promise<Map<string, CounterSaleLineProduct>> {
    const variants = await this.prisma.variant.findMany({
      where: { id: { in: variantIds } },
      select: { id: true, product: { select: { name: true, trackSerials: true } } },
    });
    return new Map(
      variants.map((variant) => [
        variant.id,
        { productName: variant.product.name, trackSerials: variant.product.trackSerials },
      ]),
    );
  }

  async mobileMoneyReferenceTaken(tx: Tx, reference: string): Promise<boolean> {
    const attempt = await tx.paymentAttempt.findUnique({
      where: { reference: mobileMoneyAttemptReference(reference) },
      select: { id: true },
    });
    return attempt !== null;
  }

  /**
   * Records the sale paid in full at the counter: the order's payment intent CAPTURED, one CAPTURED IN_STORE attempt
   * (channel CASH or MOBILE_MONEY; mobile money keeps the payer's reference) and, for cash, a collection with the
   * cashier as collector and the cash handed over.
   */
  async capturePayment(
    tx: Tx,
    sale: { orderId: string; amount: Prisma.Decimal; currency: string; cashierId: string; at: Date },
    payment: CounterPayment,
  ): Promise<CapturedCounterPayment> {
    const { orderId, amount, currency, cashierId, at } = sale;
    const intent = await tx.paymentIntent.create({ data: { orderId, amount, currency } });
    const { count } = await tx.paymentIntent.updateMany({
      where: { id: intent.id, status: { in: intentAllowedFrom(PaymentIntentStatus.CAPTURED) } },
      data: { status: PaymentIntentStatus.CAPTURED },
    });
    if (count === 0) throw new Error(`Payment intent of new order "${orderId}" could not be captured`);
    const attempt = await tx.paymentAttempt.create({
      data: {
        intentId: intent.id,
        provider: PaymentProvider.IN_STORE,
        amount,
        currency,
        channel: payment.method === CounterPaymentMethod.CASH ? PaymentChannel.CASH : PaymentChannel.MOBILE_MONEY,
        status: PaymentStatus.CAPTURED,
        ...(payment.method === CounterPaymentMethod.MOBILE_MONEY && {
          reference: mobileMoneyAttemptReference(payment.reference),
        }),
      },
    });
    await InvoiceNumbers.numberInvoice(tx, attempt.id);
    if (payment.method !== CounterPaymentMethod.CASH) return { attemptId: attempt.id, cashCollectionId: null };
    const collection = await tx.cashCollection.create({
      data: {
        orderId,
        attemptId: attempt.id,
        amount,
        amountTendered: payment.amountTendered,
        currency,
        recordedById: cashierId,
        riderId: cashierId,
        collectedAt: at,
      },
    });
    return { attemptId: attempt.id, cashCollectionId: collection.id };
  }
}
