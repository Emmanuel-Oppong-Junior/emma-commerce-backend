import { OrderStatus, RefundStatus, ReturnStatus } from '../generated/prisma/client';
import { DELETABLE_STATUSES } from '../order/order-status';
import { isReturnFinal } from '../returns/return-status';

/** `extensions.reason` of a refused account closure. */
export type ClosureRefusal =
  'ACCOUNT_ALREADY_CLOSED' | 'STAFF_ACCOUNT' | 'OPEN_ORDERS' | 'OPEN_RETURNS' | 'OPEN_REFUNDS';

export interface ClosureFacts {
  closed: boolean;
  isStaff: boolean;
  openOrders: number;
  openReturns: number;
  openRefunds: number;
}

/** PAYMENT_REVIEW is not closed: money may still go back to the customer. */
export const OPEN_ORDER_STATUSES: OrderStatus[] = Object.values(OrderStatus).filter(
  (status) => !DELETABLE_STATUSES.includes(status),
);

export const OPEN_RETURN_STATUSES: ReturnStatus[] = Object.values(ReturnStatus).filter(
  (status) => !isReturnFinal(status),
);

/** A FAILED refund is still owed: staff retry it from the refund queue. */
export const OPEN_REFUND_STATUSES: RefundStatus[] = [RefundStatus.PENDING, RefundStatus.SENDING, RefundStatus.FAILED];

export function closureRefusal(facts: ClosureFacts): ClosureRefusal | null {
  if (facts.closed) return 'ACCOUNT_ALREADY_CLOSED';
  if (facts.isStaff) return 'STAFF_ACCOUNT';
  if (facts.openOrders > 0) return 'OPEN_ORDERS';
  if (facts.openReturns > 0) return 'OPEN_RETURNS';
  if (facts.openRefunds > 0) return 'OPEN_REFUNDS';
  return null;
}

export const CLOSURE_REFUSAL_MESSAGES: Record<ClosureRefusal, string> = {
  ACCOUNT_ALREADY_CLOSED: 'This account is already closed',
  STAFF_ACCOUNT: 'A staff account cannot be closed this way: remove its staff role first',
  OPEN_ORDERS: 'The account has orders that are not finished yet: wait for them or cancel them first',
  OPEN_RETURNS: 'The account has returns in progress: wait for them to finish or cancel them first',
  OPEN_REFUNDS: 'The account has refunds still being paid: wait for them to finish first',
};

/** What a customer must prove before closing their own account. */
export type ClosureReauthRefusal = 'PASSWORD_REQUIRED' | 'STEP_UP_REQUIRED';

/**
 * A password account confirms with its password; a social-only account first sets one with forgotPassword (which
 * proves control of the email, as for an email change). An account with two-factor authentication also needs a
 * step-up in the last 10 minutes.
 */
export function closureReauthRefusal(account: {
  hasPassword: boolean;
  passwordGiven: boolean;
  mfaEnabled: boolean;
  stepUpFresh: boolean;
}): ClosureReauthRefusal | null {
  if (!account.hasPassword || !account.passwordGiven) return 'PASSWORD_REQUIRED';
  if (account.mfaEnabled && !account.stepUpFresh) return 'STEP_UP_REQUIRED';
  return null;
}

/** Unique and undeliverable (the .invalid TLD is reserved), so the email column stays unique and non-null. */
export function closedAccountEmail(userId: string): string {
  return `closed-${userId}@closed.invalid`;
}

/** Every personal or sign-in field of the user cleared; the row stays for the orders, payments and reviews it owns. */
export function anonymisedUser(userId: string, closedAt: Date) {
  return {
    email: closedAccountEmail(userId),
    name: null,
    password: null,
    phoneNumber: null,
    phoneVerifiedAt: null,
    phoneVerifiedNumber: null,
    profilePicture: null,
    pendingEmail: null,
    emailVerifiedAt: null,
    emailVerificationToken: null,
    emailVerificationTokenExp: null,
    passwordResetToken: null,
    passwordResetTokenExp: null,
    mfaSecret: null,
    mfaEnabledAt: null,
    mfaLastUsedStep: null,
    referralCode: null,
    failedLoginAttempts: 0,
    lockedUntil: null,
    isActive: false,
    closedAt,
  };
}

export const REMOVED = '[removed]';

/** For a saved address an order still points at (the FK restricts deletes); the order keeps its own snapshot. */
export const ANONYMISED_ADDRESS = {
  recipientName: null,
  phone: null,
  region: null,
  street: REMOVED,
  city: REMOVED,
  area: null,
  landmark: null,
  ghanaPostGps: null,
  latitude: null,
  longitude: null,
  zipCode: null,
};
