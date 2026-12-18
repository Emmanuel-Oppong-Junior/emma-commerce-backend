import { badRequest } from '../commons/refusals';
import { Prisma } from '../generated/prisma/client';
import { fromSubunits } from './payment-verification';
import { ProviderRefund, ProviderRefundState, RefundNotice } from './refund-notice';

const REFUND_EVENT_PREFIX = 'refund.';
const MAX_STATUS_LENGTH = 50;

/*
 * Paystack refund statuses seen on this integration: "pending" and "processed" (webhooks refund.pending and
 * refund.processed). "failed" is the documented failure. Every other status ("processing", "needs-attention", ...)
 * leaves the refund in flight: it is never settled on a guess.
 */
const STATES: Record<string, ProviderRefundState> = {
  processed: ProviderRefundState.PROCESSED,
  failed: ProviderRefundState.FAILED,
};

export function isPaystackRefundEvent(event: string): boolean {
  return event.startsWith(REFUND_EVENT_PREFIX);
}

export function paystackRefundState(status: string): ProviderRefundState {
  return STATES[status] ?? ProviderRefundState.PENDING;
}

/**
 * Validates the `data` of a signed Paystack refund webhook (refund.pending, refund.processed, refund.failed, ...):
 * `id` is Paystack's refund id (the one the create call returned), `transaction_reference` our attempt reference,
 * `amount` in subunits. The status is `data.status`, else the event's suffix. A missing field is BAD_REQUEST.
 */
export function parsePaystackRefundEvent(event: string, data: Record<string, unknown>): RefundNotice {
  const providerRefundId = idOf(data.id);
  if (!providerRefundId) refuse(event, 'id');
  const reference = text(data.transaction_reference);
  if (!reference) refuse(event, 'transaction_reference');
  const amount = majorAmountOf(data.amount);
  if (!amount) refuse(event, 'amount');
  const currency = text(data.currency);
  if (!currency || !/^[A-Z]{3}$/.test(currency)) refuse(event, 'currency');
  const providerStatus = (text(data.status) ?? event.slice(REFUND_EVENT_PREFIX.length)).slice(0, MAX_STATUS_LENGTH);
  return {
    providerRefundId: providerRefundId as string,
    state: paystackRefundState(providerStatus),
    providerStatus,
    reference: reference as string,
    amount: (amount as Prisma.Decimal).toFixed(2),
    currency: currency as string,
  };
}

/** A refund from Paystack's create or fetch call in the port's shape; an unmapped status keeps it in flight. */
export function toProviderRefund(refund: { id: string; status: string }): ProviderRefund {
  const providerStatus = refund.status.slice(0, MAX_STATUS_LENGTH);
  return { providerRefundId: refund.id, state: paystackRefundState(providerStatus), providerStatus };
}

function idOf(value: unknown): string | null {
  if (Number.isSafeInteger(value)) return String(value);
  return text(value);
}

// Paystack's documentation shows refund amounts as numeric strings; this integration's webhooks send integers.
function majorAmountOf(value: unknown): Prisma.Decimal | null {
  if (typeof value === 'string' && /^\d{1,15}$/.test(value)) return new Prisma.Decimal(value).div(100);
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? fromSubunits(value) : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function refuse(event: string, field: string): never {
  throw badRequest('INVALID_WEBHOOK', `Paystack ${event} webhook has no valid ${field}`);
}
