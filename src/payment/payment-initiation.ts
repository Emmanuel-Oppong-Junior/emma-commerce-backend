import { NotFoundException } from '@nestjs/common';
import { badRequest, conflict, Refusal } from '../commons/refusals';
import {
  OrderStatus,
  PaymentChannel,
  PaymentIntentStatus,
  PaymentMethod,
  PaymentStatus,
} from '../generated/prisma/client';
import { Decimal } from '@prisma/client/runtime/client';
import { PAID_INTENT_STATUSES } from './payment-intent-status';

/**
 * What initiation needs to know about an order to decide whether it can be paid. Without `paymentIntent` the
 * payment-history checks are skipped; the locked re-check that opens the attempt always passes it.
 */
export interface PayableOrder {
  id: string;
  userId: string | null;
  status: OrderStatus;
  deleted: boolean;
  paymentMethod: PaymentMethod;
  paymentIntent?: { status: PaymentIntentStatus; attempts: { status: PaymentStatus }[] } | null;
}

/** An earlier attempt found under the same idempotency key. */
export interface KeyedAttempt {
  status: PaymentStatus;
  authorizationUrl: string | null;
}

/**
 * Refuses an order that cannot be paid now. `userId` is the paying customer, whose order it must be; null for a guest
 * (P6-G.1), whose order access token already named the order.
 */
export function assertOrderPayable<T extends PayableOrder>(
  order: T | null,
  orderId: string,
  userId: string | null,
): asserts order is T {
  // Someone else's order answers like a missing one, as every customer-scoped read does.
  if (!order || order.deleted || (userId !== null && order.userId !== userId)) {
    throw new NotFoundException(`Order "${orderId}" not found`);
  }
  if (order.paymentMethod === PaymentMethod.CASH_ON_DELIVERY) {
    throw badRequest('CASH_ON_DELIVERY_ORDER', 'This order uses cash on delivery. Online payment is not available.');
  }
  const intent = order.paymentIntent;
  if (
    (intent && PAID_INTENT_STATUSES.includes(intent.status)) ||
    intent?.attempts.some((attempt) => attempt.status === PaymentStatus.CAPTURED)
  ) {
    throw badRequest('ORDER_ALREADY_PAID', 'Payment for this order has already been completed');
  }
  if (order.status !== OrderStatus.PLACED) {
    throw badRequest(
      Refusal.INVALID_STATUS_TRANSITION,
      `Order "${orderId}" is ${order.status} and can no longer be paid`,
      {
        status: order.status,
      },
    );
  }
}

/** The checkout URL to hand back when a request repeats an idempotency key. */
export function checkoutUrlForReplay(attempt: KeyedAttempt): string {
  if (attempt.status !== PaymentStatus.PENDING) {
    throw conflict(
      'PAYMENT_ATTEMPT_CLOSED',
      `The payment attempt for this idempotency key is ${attempt.status}; start a new attempt with a new key`,
      { status: attempt.status },
    );
  }
  if (!attempt.authorizationUrl) {
    throw conflict(
      'PAYMENT_ATTEMPT_IN_PROGRESS',
      'A payment attempt with this idempotency key is still being set up; retry shortly',
    );
  }
  return attempt.authorizationUrl;
}

/** What POST /payment/initialize (and its guest twin) answers: the checkout to open and the attempt it belongs to. */
export interface InitializedPayment {
  id: string;
  orderId: string;
  /** The provider reference: what verifyPayment / verifyGuestPayment take and Paystack appends to the callback URL. */
  reference: string | null;
  authorizationUrl: string;
  status: PaymentStatus;
  paymentMethod: PaymentChannel | null;
  amount: { amount: string; currency: string };
  createdAt: Date;
}

export function toInitializedPayment(
  attempt: {
    id: string;
    orderId: string;
    transactionId: string | null;
    status: PaymentStatus;
    paymentMethod: PaymentChannel | null;
    amount: Decimal;
    currency: string;
    createdAt: Date;
  },
  authorizationUrl: string,
): InitializedPayment {
  return {
    id: attempt.id,
    orderId: attempt.orderId,
    reference: attempt.transactionId,
    authorizationUrl,
    status: attempt.status,
    paymentMethod: attempt.paymentMethod,
    amount: { amount: attempt.amount.toFixed(2), currency: attempt.currency },
    createdAt: attempt.createdAt,
  };
}
