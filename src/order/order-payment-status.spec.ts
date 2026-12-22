import { OrderStatus, PaymentIntentStatus } from '../generated/prisma/client';
import { orderPaymentStatus } from './order-payment-status';

const placed = { from: null };
const reviewed = { from: OrderStatus.PAYMENT_REVIEW };

describe('orderPaymentStatus (UAT-135)', () => {
  it("shows the intent's status for an ordinary order, and null before any payment", () => {
    expect(
      orderPaymentStatus({
        status: OrderStatus.CONFIRMED,
        intentStatus: PaymentIntentStatus.CAPTURED,
        events: [placed],
      }),
    ).toBe('CAPTURED');
    expect(orderPaymentStatus({ status: OrderStatus.PLACED, intentStatus: null, events: [placed] })).toBeNull();
    expect(
      orderPaymentStatus({
        status: OrderStatus.CANCELLED,
        intentStatus: PaymentIntentStatus.CANCELLED,
        events: [placed],
      }),
    ).toBe('CANCELLED');
  });

  it('shows a payment that arrived after the order closed as awaiting refund, then refunded', () => {
    expect(
      orderPaymentStatus({
        status: OrderStatus.PAYMENT_REVIEW,
        intentStatus: PaymentIntentStatus.CANCELLED,
        events: [placed],
      }),
    ).toBe('AWAITING_REFUND');
    expect(
      orderPaymentStatus({
        status: OrderStatus.CANCELLED,
        intentStatus: PaymentIntentStatus.CANCELLED,
        events: [placed, reviewed],
      }),
    ).toBe('REFUNDED');
  });

  it('keeps the status of a payment accepted before the order closed', () => {
    expect(
      orderPaymentStatus({
        status: OrderStatus.PAYMENT_REVIEW,
        intentStatus: PaymentIntentStatus.PARTIALLY_REFUNDED,
        events: [placed],
      }),
    ).toBe('PARTIALLY_REFUNDED');
  });
});
