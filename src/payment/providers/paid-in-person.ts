import { PaymentProvider, RefundMethod } from '../../generated/prisma/client';

/** Money taken in person (cash on delivery, the shop counter): no provider holds it, so it cannot be disputed. */
const PAID_IN_PERSON: readonly PaymentProvider[] = [PaymentProvider.CASH_ON_DELIVERY, PaymentProvider.IN_STORE];

export function paidInPerson(provider: PaymentProvider): boolean {
  return PAID_IN_PERSON.includes(provider);
}

/**
 * How a refund of a payment goes back: in person (CASH, recorded PROCESSED at once) for money taken in person,
 * including a counter sale paid by mobile money to the shop's merchant number, which staff send back themselves;
 * otherwise through the provider.
 */
export function refundMethodFor(provider: PaymentProvider): RefundMethod {
  return paidInPerson(provider) ? RefundMethod.CASH : RefundMethod.PROVIDER;
}
