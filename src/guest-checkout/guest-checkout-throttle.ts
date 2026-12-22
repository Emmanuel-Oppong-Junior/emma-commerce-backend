import { ExecutionContext } from '@nestjs/common';
import { GqlExecutionContext } from '@nestjs/graphql';
import { badRequest } from '../commons/refusals';

/**
 * Guest checkout limits (UAT-116). Many shoppers share one address (carrier NAT on mobile data, office Wi-Fi), so the
 * per-IP limit only stops floods; the tight limit counts per guest cart, guest order or phone, which one shopper owns.
 */
const MINUTE = 60000;
const PER_NETWORK = { auth: { ttl: MINUTE, limit: 60 } };

type Args = Record<string, unknown> & { input?: Record<string, unknown> };

// Guards run before the ValidationPipe: GraphQL has coerced the arguments to strings, but nothing more.
function stringArg(context: ExecutionContext, read: (args: Args) => unknown, name: string): string {
  const value = read(GqlExecutionContext.create(context).getArgs<Args>());
  if (typeof value !== 'string') throw badRequest('ARGUMENT_REQUIRED', `Expected ${name} to be a string`);
  return value;
}

export function trackGuestCart(_req: Record<string, unknown>, context: ExecutionContext): string {
  return `guest-cart:${stringArg(context, (args) => args.guestCartToken, 'guestCartToken')}`;
}

export function trackGuestOrder(_req: Record<string, unknown>, context: ExecutionContext): string {
  return `guest-order:${stringArg(context, (args) => args.orderAccessToken, 'orderAccessToken')}`;
}

/** POST /payment/guest/initialize: the body names the order (read raw, before validation). */
export function trackGuestPaymentBody(req: Record<string, unknown>): string {
  const token = (req.body as { orderAccessToken?: unknown } | undefined)?.orderAccessToken;
  if (typeof token !== 'string') throw badRequest('ARGUMENT_REQUIRED', 'Expected orderAccessToken to be a string');
  return `guest-order:${token}`;
}

/** The digits of the phone, so +233 24..., 024... and spaced variants share one count. */
export function trackGuestPhone(_req: Record<string, unknown>, context: ExecutionContext): string {
  const digits = stringArg(context, (args) => args.input?.phone, 'input.phone').replace(/\D/g, '');
  return `guest-phone:${digits.replace(/^(233|0)/, '')}`;
}

const perShopper = (limit: number, getTracker: typeof trackGuestCart) => ({
  ...PER_NETWORK,
  guestCheckout: { ttl: MINUTE, limit, getTracker },
});

export const GUEST_THROTTLES = {
  /** No cart yet: per network only. */
  createCart: PER_NETWORK,
  requestPhoneCode: perShopper(5, trackGuestCart),
  verifyPhone: perShopper(10, trackGuestCart),
  placeOrder: perShopper(5, trackGuestCart),
  verifyPayment: perShopper(10, trackGuestOrder),
  requestOrderLink: perShopper(5, trackGuestPhone),
  initializePayment: {
    payment: { ttl: MINUTE, limit: 60 },
    guestCheckout: { ttl: MINUTE, limit: 5, getTracker: trackGuestPaymentBody },
  },
};
