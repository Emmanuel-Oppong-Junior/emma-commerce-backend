import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { OrderStatus, PaymentIntentStatus, PaymentMethod, PaymentStatus } from '../generated/prisma/client';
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
  if (!order || order.deleted) throw new NotFoundException(`Order "${orderId}" not found`);
  if (userId !== null && order.userId !== userId) throw new ForbiddenException('Order does not belong to you');
  if (order.paymentMethod === PaymentMethod.CASH_ON_DELIVERY) {
    throw new BadRequestException('This order uses cash on delivery. Online payment is not available.');
  }
  const intent = order.paymentIntent;
  if (
    (intent && PAID_INTENT_STATUSES.includes(intent.status)) ||
    intent?.attempts.some((attempt) => attempt.status === PaymentStatus.CAPTURED)
  ) {
    throw new BadRequestException('Payment for this order has already been completed');
  }
  if (order.status !== OrderStatus.PLACED) {
    throw new BadRequestException(`Order "${orderId}" is ${order.status} and can no longer be paid`);
  }
}

/** The checkout URL to hand back when a request repeats an idempotency key. */
export function checkoutUrlForReplay(attempt: KeyedAttempt): string {
  if (attempt.status !== PaymentStatus.PENDING) {
    throw new ConflictException(
      `The payment attempt for this idempotency key is ${attempt.status}; start a new attempt with a new key`,
    );
  }
  if (!attempt.authorizationUrl) {
    throw new ConflictException('A payment attempt with this idempotency key is still being set up; retry shortly');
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
  paymentMethod: string;
  amount: { amount: string; currency: string };
  createdAt: Date;
}

export function toInitializedPayment(
  attempt: {
    id: string;
    orderId: string;
    transactionId: string | null;
    status: PaymentStatus;
    paymentMethod: string;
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
