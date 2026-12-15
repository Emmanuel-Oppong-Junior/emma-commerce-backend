import { BadGatewayException } from '@nestjs/common';
import {
  OrderStatus,
  PaymentIntentStatus,
  PaymentReviewReason,
  PaymentStatus,
  Prisma,
} from '../generated/prisma/client';
import { PAID_INTENT_STATUSES } from './payment-intent-status';

/** The provider's verdict on one transaction, checked at the boundary. `amount` is in subunits (pesewas). */
export interface ProviderVerification {
  reference: string;
  status: string;
  amount: number;
  currency: string;
  /** The card's fingerprint (Paystack: authorization.signature) when a card was charged, for velocity checks only. */
  cardFingerprint?: string;
}

/** The locked ledger and order state a verification is decided against. */
export interface AttemptState {
  status: PaymentStatus;
  amount: Prisma.Decimal;
  currency: string;
  intentStatus: PaymentIntentStatus;
  rawStatus: string | null;
  reviewReason: PaymentReviewReason | null;
  order: { status: OrderStatus; deleted: boolean };
}

/** What decides whether an attempt still waits for the provider's verdict. */
export type AttemptVerdictState = Pick<AttemptState, 'status' | 'rawStatus' | 'reviewReason'>;

export type VerificationOutcome =
  | { kind: 'settled' }
  | { kind: 'unresolved' }
  | { kind: 'failed' }
  | { kind: 'paid' }
  | { kind: 'review'; reason: PaymentReviewReason; attemptStatus: ReviewedAttemptStatus };

/** A wrong amount or currency never counts as payment; a correct charge the order cannot take stays CAPTURED. */
export type ReviewedAttemptStatus = typeof PaymentStatus.CAPTURED | typeof PaymentStatus.FAILED;

const PROVIDER_SUCCESS = 'success';
const PROVIDER_FAILED = 'failed';
const OPEN_ATTEMPT_STATUSES: PaymentStatus[] = [PaymentStatus.PENDING, PaymentStatus.CANCELLED];

export function isSettled(status: PaymentStatus): boolean {
  return !OPEN_ATTEMPT_STATUSES.includes(status);
}

/**
 * A FAILED attempt the provider declined (not one flagged for review, nor one whose checkout never opened). Paystack's
 * checkout lets the customer retry on the same reference, so a decline can still be followed by a success.
 */
export function isDeclined(attempt: AttemptVerdictState): boolean {
  return (
    attempt.status === PaymentStatus.FAILED && attempt.reviewReason === null && attempt.rawStatus === PROVIDER_FAILED
  );
}

/** Open attempts and declined ones are settled by asking the provider; any other attempt is final. */
export function awaitsProviderVerdict(attempt: AttemptVerdictState): boolean {
  return !isSettled(attempt.status) || isDeclined(attempt);
}

/** Rejects a provider response that cannot be trusted to settle the attempt for `reference`. */
export function parseProviderVerification(
  reference: string,
  data:
    | { reference?: unknown; status?: unknown; amount?: unknown; currency?: unknown; authorization?: unknown }
    | undefined,
): ProviderVerification {
  if (data?.reference !== reference) {
    throw new BadGatewayException(
      `Payment provider answered for reference "${String(data?.reference)}" instead of "${reference}"`,
    );
  }
  if (typeof data.status !== 'string') {
    throw new BadGatewayException(`Payment provider returned no status for reference "${reference}"`);
  }
  const card = cardFingerprintOf(data.authorization);
  if (data.status !== PROVIDER_SUCCESS) {
    return { reference, status: data.status, amount: 0, currency: '', ...card };
  }
  if (!Number.isSafeInteger(data.amount) || typeof data.currency !== 'string') {
    throw new BadGatewayException(
      `Payment provider returned a success without a valid amount and currency for reference "${reference}"`,
    );
  }
  return { reference, status: data.status, amount: data.amount as number, currency: data.currency, ...card };
}

function cardFingerprintOf(authorization: unknown): { cardFingerprint?: string } {
  if (typeof authorization !== 'object' || authorization === null) return {};
  const { signature } = authorization as { signature?: unknown };
  return typeof signature === 'string' && signature !== '' ? { cardFingerprint: signature } : {};
}

/**
 * Decides what a provider verdict means for an attempt. Money is accepted as payment for the order only when the
 * provider reports success for exactly the attempt's amount and currency, the order is still PLACED and nothing
 * else has paid it. Any other captured charge is kept on the ledger and flagged for review and refund. A declined
 * attempt only moves on a success.
 */
export function decideVerification(state: AttemptState, verified: ProviderVerification): VerificationOutcome {
  if (!awaitsProviderVerdict(state)) return { kind: 'settled' };
  if (isDeclined(state) && verified.status !== PROVIDER_SUCCESS) return { kind: 'settled' };
  if (verified.status === PROVIDER_FAILED) return { kind: 'failed' };
  if (verified.status !== PROVIDER_SUCCESS) return { kind: 'unresolved' };

  if (verified.currency !== state.currency) {
    return { kind: 'review', reason: PaymentReviewReason.CURRENCY_MISMATCH, attemptStatus: PaymentStatus.FAILED };
  }
  if (!toSubunits(state.amount).equals(verified.amount)) {
    return { kind: 'review', reason: PaymentReviewReason.AMOUNT_MISMATCH, attemptStatus: PaymentStatus.FAILED };
  }
  if (PAID_INTENT_STATUSES.includes(state.intentStatus)) {
    return { kind: 'review', reason: PaymentReviewReason.ALREADY_PAID, attemptStatus: PaymentStatus.CAPTURED };
  }
  if (state.order.deleted || state.order.status !== OrderStatus.PLACED) {
    return { kind: 'review', reason: PaymentReviewReason.ORDER_NOT_PAYABLE, attemptStatus: PaymentStatus.CAPTURED };
  }
  return { kind: 'paid' };
}

function toSubunits(amount: Prisma.Decimal): Prisma.Decimal {
  return amount.mul(100);
}

export function fromSubunits(subunits: number): Prisma.Decimal {
  return new Prisma.Decimal(subunits).div(100);
}

export function autoRefundKey(attemptId: string): string {
  return `auto-refund:${attemptId}`;
}
