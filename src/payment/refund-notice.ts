import { Prisma } from '../generated/prisma/client';

/** Where a refund stands at the provider, in a provider-neutral shape. */
export enum ProviderRefundState {
  /** Accepted, money not yet back with the customer (Paystack: pending, processing, ...). */
  PENDING = 'PENDING',
  PROCESSED = 'PROCESSED',
  FAILED = 'FAILED',
}

export interface ProviderRefund {
  providerRefundId: string;
  state: ProviderRefundState;
  /** The provider's own status word, kept on the refund for staff. */
  providerStatus: string;
}

/**
 * A provider's refund webhook reduced to what settling the refund needs. The adapter builds it from a signed delivery
 * and the inbox stores it as the event payload (`{ event, refund }`), so the worker never reads provider fields.
 */
export interface RefundNotice extends ProviderRefund {
  /** Our reference of the refunded payment attempt. */
  reference: string;
  /** In major units, e.g. "59.00". */
  amount: string;
  currency: string;
}

const STATES = Object.values(ProviderRefundState) as string[];

/** The refund notice of a stored webhook event, or null when the event is not about a refund. */
export function storedRefundNotice(payload: Prisma.JsonValue): RefundNotice | null {
  if (!isRecord(payload) || !isRecord(payload.refund)) return null;
  const notice = payload.refund;
  const valid =
    STATES.includes(notice.state as string) &&
    isText(notice.providerRefundId) &&
    isText(notice.providerStatus) &&
    isText(notice.reference) &&
    isText(notice.amount) &&
    isText(notice.currency);
  if (!valid) throw new Error('Stored refund notice is malformed');
  return notice as unknown as RefundNotice;
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
