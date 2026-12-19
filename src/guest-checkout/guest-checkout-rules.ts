import { BadRequestException } from '@nestjs/common';
import { PaymentMethod } from '../generated/prisma/client';
import { ANONYMOUS_CUSTOMER, PricingPromotion } from '../pricing/price';
import type { PromotionPricingFacts } from '../promotions/promotions.service';
import { codRefusalError, CodUnavailableReason } from '../cod/cod-risk';

/** `extensions.reason` when a guest enters a coupon whose promotion needs an account. */
export const COUPON_NEEDS_ACCOUNT = 'COUPON_NEEDS_ACCOUNT';
/** `extensions.reason` when a guest checks out before verifying the phone by SMS code. */
export const GUEST_PHONE_NOT_VERIFIED = 'GUEST_PHONE_NOT_VERIFIED';

/**
 * Whether a guest may get the promotion: guests are visitors, so not first-order or customer-group promotions, and
 * a per-customer limit needs an identity to count against, which a guest does not have.
 */
export function openToGuests(
  promotion: Pick<PricingPromotion, 'firstOrderOnly' | 'customerGroupIds' | 'perCustomerLimit'>,
) {
  return !promotion.firstOrderOnly && promotion.customerGroupIds.length === 0 && promotion.perCustomerLimit === null;
}

/**
 * The pricing facts of a guest checkout: the promotions open to guests and a visitor's (empty) history, so no
 * customer-group price lists either. A coupon unlocking a promotion that is not open to guests is refused.
 */
export function guestPricingFacts(facts: PromotionPricingFacts): PromotionPricingFacts {
  const couponPromotion =
    facts.couponCode && facts.promotions.find((promotion) => promotion.id === facts.couponCode!.promotionId);
  if (couponPromotion && !openToGuests(couponPromotion)) {
    throw new BadRequestException({
      message: 'This coupon needs an account: sign in or create one to use it',
      extensions: { reason: COUPON_NEEDS_ACCOUNT },
    });
  }
  return { ...facts, promotions: facts.promotions.filter(openToGuests), customer: ANONYMOUS_CUSTOMER };
}

/** A guest orders only with the phone verified by SMS code on the cart, and only that phone. */
export function assertGuestPhoneVerified(
  cart: { guestPhone: string | null; guestPhoneVerifiedAt: Date | null },
  phone: string,
): void {
  if (!cart.guestPhoneVerifiedAt || cart.guestPhone !== phone) {
    throw new BadRequestException({
      message: 'Verify your phone number with the code we text you (requestGuestPhoneVerification) before ordering',
      extensions: { reason: GUEST_PHONE_NOT_VERIFIED },
    });
  }
}

// IANA-reserved (RFC 2606): a well-formed address providers accept, whose mail is never delivered to anyone.
const RESERVED_PAYER_DOMAIN = 'example.com';
const LOCAL_ONLY_TLDS = new Set(['localhost', 'local', 'test', 'invalid', 'internal', 'lan', 'home', 'example']);

/**
 * The email a guest order without one opens its provider checkout with (Paystack requires an email and refuses one at
 * a host such as `localhost`, UAT-114): an address at the storefront's own domain when it is a public domain name, so a
 * provider receipt never goes to a third party, else at the reserved example.com (local and test setups).
 */
export function guestPayerEmail(orderId: string, frontendUrl: string): string {
  const host = new URL(frontendUrl).hostname;
  const labels = host.split('.');
  const tld = labels[labels.length - 1];
  const publicDomain = labels.length >= 2 && /^[a-z]{2,63}$/.test(tld) && !LOCAL_ONLY_TLDS.has(tld);
  return `guest-order-${orderId}@${publicDomain ? host : RESERVED_PAYER_DOMAIN}`;
}

/** Guests pay online: cash on delivery stays with accounts whose phone is verified. */
export function assertGuestPaymentMethod(method: PaymentMethod | undefined): void {
  if (method === PaymentMethod.CASH_ON_DELIVERY) throw codRefusalError(CodUnavailableReason.GUEST_CHECKOUT);
}

/** `extensions.reason` when staff resend the access link of an order that is not (or no longer) a guest order. */
export const NOT_A_GUEST_ORDER = 'NOT_A_GUEST_ORDER';
/** Links texted for one order per day at the guest's request; more requests are answered alike and send nothing. */
export const GUEST_LINK_REQUESTS_PER_DAY = 3;

/**
 * Whether a guest's request for the order's link is honoured (UAT-013): a guest order not attached to an account, the
 * phone given is its verified phone, and fewer than GUEST_LINK_REQUESTS_PER_DAY earlier matching requests in the
 * order's current day. The caller answers alike either way, so the outcome never leaves the server.
 */
export function guestLinkRequestHonoured(
  order: { userId: string | null; guestPhone: string | null; deleted: boolean } | null,
  phone: string,
  linksRequestedToday: number,
): boolean {
  if (!order || order.deleted || order.userId !== null || order.guestPhone !== phone) return false;
  return linksRequestedToday < GUEST_LINK_REQUESTS_PER_DAY;
}
