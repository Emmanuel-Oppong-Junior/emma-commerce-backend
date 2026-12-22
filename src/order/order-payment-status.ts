import { OrderStatus, PaymentIntentStatus } from '../generated/prisma/client';
import { PAID_INTENT_STATUSES } from '../payment/payment-intent-status';
import { PaymentIntentStatusEnum } from './enums/order.enum';

export interface OrderPaymentFacts {
  status: OrderStatus;
  intentStatus: PaymentIntentStatus | null;
  /** The order's status history; only `from` is read. */
  events: readonly { from?: OrderStatus | null }[];
}

/**
 * The payment status an order shows (UAT-135). A payment that arrived after the order was cancelled or expired leaves
 * the intent CANCELLED (it was never accepted) while the money is held: the order reads AWAITING_REFUND in
 * PAYMENT_REVIEW and REFUNDED once that refund is processed (the order then moved PAYMENT_REVIEW -> CANCELLED). An
 * order paid before it closed keeps its intent's own status.
 */
export function orderPaymentStatus({
  status,
  intentStatus,
  events,
}: OrderPaymentFacts): PaymentIntentStatusEnum | null {
  const paidBefore = intentStatus !== null && PAID_INTENT_STATUSES.includes(intentStatus);
  if (!paidBefore) {
    if (status === OrderStatus.PAYMENT_REVIEW) return PaymentIntentStatusEnum.AWAITING_REFUND;
    if (status === OrderStatus.CANCELLED && events.some((event) => event.from === OrderStatus.PAYMENT_REVIEW)) {
      return PaymentIntentStatusEnum.REFUNDED;
    }
  }
  return intentStatus === null ? null : PaymentIntentStatusEnum[intentStatus];
}
