import { badRequest } from '../../commons/refusals';
import { PaymentProviderMode } from '../../generated/prisma/client';

const SECRET_KEY = /^sk_(test|live)_[A-Za-z0-9]+$/;
const PUBLIC_KEY = /^pk_(test|live)_[A-Za-z0-9]+$/;

/** Test or live, from the key's prefix; null for a key without a recognised prefix. */
function modeOf(key: string, pattern: RegExp): PaymentProviderMode | null {
  const match = pattern.exec(key);
  if (!match) return null;
  return match[1] === 'live' ? PaymentProviderMode.LIVE : PaymentProviderMode.TEST;
}

/** The mode of a Paystack secret key typed by staff; refuses anything but an sk_test_/sk_live_ key. */
export function paystackModeOf(secretKey: string): PaymentProviderMode {
  const mode = modeOf(secretKey, SECRET_KEY);
  if (!mode)
    throw badRequest(
      'INVALID_PAYSTACK_KEY',
      'secretKey must be a Paystack secret key starting with sk_test_ or sk_live_',
    );
  return mode;
}

/** A PAYSTACK_SECRET_KEY from the environment is not checked at startup, so its mode may be unknown. */
export function envPaystackModeOf(secretKey: string): PaymentProviderMode | null {
  return modeOf(secretKey, SECRET_KEY);
}

/** The public key must be a Paystack public key of the same mode as the secret key. */
export function assertPublicKeyMatches(publicKey: string, mode: PaymentProviderMode): void {
  const publicMode = modeOf(publicKey, PUBLIC_KEY);
  if (!publicMode)
    throw badRequest(
      'INVALID_PAYSTACK_KEY',
      'publicKey must be a Paystack public key starting with pk_test_ or pk_live_',
    );
  if (publicMode !== mode) {
    throw badRequest(
      'PAYSTACK_KEY_MODE_MISMATCH',
      `publicKey is a ${publicMode} key but secretKey is a ${mode} key; use the keys of one Paystack mode`,
    );
  }
}

/** Paystack returns the customer, with the payment reference, to the callback: https in production (UAT-119). */
export function assertCallbackUrlAllowed(callbackUrl: string, production: boolean): void {
  if (production && new URL(callbackUrl).protocol !== 'https:') {
    throw badRequest(
      'CALLBACK_URL_NOT_HTTPS',
      `callbackUrl must be an https URL in production; got ${new URL(callbackUrl).protocol.replace(':', '')}`,
    );
  }
}

/** All a read ever shows of a secret. */
export function lastFour(secret: string): string {
  return secret.slice(-4);
}
