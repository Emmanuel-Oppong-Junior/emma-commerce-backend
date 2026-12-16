import { OrderStatus, RefundStatus, ReturnStatus } from '../generated/prisma/client';
import {
  ANONYMISED_ADDRESS,
  anonymisedUser,
  closedAccountEmail,
  ClosureFacts,
  closureReauthRefusal,
  closureRefusal,
  OPEN_ORDER_STATUSES,
  OPEN_REFUND_STATUSES,
  OPEN_RETURN_STATUSES,
} from './account-closure-rules';

const NOTHING_OPEN: ClosureFacts = { closed: false, isStaff: false, openOrders: 0, openReturns: 0, openRefunds: 0 };

describe('closureRefusal', () => {
  it('allows a customer with nothing unfinished', () => {
    expect(closureRefusal(NOTHING_OPEN)).toBeNull();
  });

  it.each([
    [{ closed: true }, 'ACCOUNT_ALREADY_CLOSED'],
    [{ isStaff: true }, 'STAFF_ACCOUNT'],
    [{ openOrders: 1 }, 'OPEN_ORDERS'],
    [{ openReturns: 2 }, 'OPEN_RETURNS'],
    [{ openRefunds: 1 }, 'OPEN_REFUNDS'],
  ])('refuses %j with %s', (facts, reason) => {
    expect(closureRefusal({ ...NOTHING_OPEN, ...facts })).toBe(reason);
  });

  it('names the first refusal in order: closed, staff, orders, returns, refunds', () => {
    expect(closureRefusal({ closed: true, isStaff: true, openOrders: 1, openReturns: 1, openRefunds: 1 })).toBe(
      'ACCOUNT_ALREADY_CLOSED',
    );
    expect(closureRefusal({ ...NOTHING_OPEN, openOrders: 1, openReturns: 1, openRefunds: 1 })).toBe('OPEN_ORDERS');
    expect(closureRefusal({ ...NOTHING_OPEN, openReturns: 1, openRefunds: 1 })).toBe('OPEN_RETURNS');
  });
});

describe('what counts as unfinished', () => {
  it('treats every order not completed, cancelled or expired as open, PAYMENT_REVIEW included', () => {
    expect(OPEN_ORDER_STATUSES.sort()).toEqual(
      [OrderStatus.PLACED, OrderStatus.CONFIRMED, OrderStatus.IN_FULFILMENT, OrderStatus.PAYMENT_REVIEW].sort(),
    );
  });

  it('treats returns before a final status as open', () => {
    expect(OPEN_RETURN_STATUSES).not.toEqual(expect.arrayContaining([ReturnStatus.REFUNDED]));
    expect(OPEN_RETURN_STATUSES.sort()).toEqual(
      [
        ReturnStatus.REQUESTED,
        ReturnStatus.APPROVED,
        ReturnStatus.RECEIVED,
        ReturnStatus.INSPECTED,
        ReturnStatus.REFUND_PENDING,
      ].sort(),
    );
  });

  it('treats a failed refund as still owed', () => {
    expect(OPEN_REFUND_STATUSES).toEqual([RefundStatus.PENDING, RefundStatus.SENDING, RefundStatus.FAILED]);
  });
});

describe('closureReauthRefusal', () => {
  const account = { hasPassword: true, passwordGiven: true, mfaEnabled: false, stepUpFresh: false };

  it('accepts a password account confirming with its password', () => {
    expect(closureReauthRefusal(account)).toBeNull();
  });

  it('needs the password, and a social-only account to set one first', () => {
    expect(closureReauthRefusal({ ...account, passwordGiven: false })).toBe('PASSWORD_REQUIRED');
    expect(closureReauthRefusal({ ...account, hasPassword: false })).toBe('PASSWORD_REQUIRED');
  });

  it('needs a fresh step-up on top of the password for a two-factor account', () => {
    expect(closureReauthRefusal({ ...account, mfaEnabled: true })).toBe('STEP_UP_REQUIRED');
    expect(closureReauthRefusal({ ...account, mfaEnabled: true, stepUpFresh: true })).toBeNull();
  });
});

describe('anonymisation plan', () => {
  const closedAt = new Date('2026-12-16T10:00:00Z');

  it('replaces the email with a unique undeliverable address', () => {
    expect(closedAccountEmail('u1')).toBe('closed-u1@closed.invalid');
    expect(closedAccountEmail('u1')).not.toBe(closedAccountEmail('u2'));
  });

  it('clears every personal and sign-in field and deactivates the account', () => {
    const plan = anonymisedUser('u1', closedAt);

    expect(plan).toMatchObject({ email: 'closed-u1@closed.invalid', isActive: false, closedAt });
    for (const field of [
      'name',
      'password',
      'phoneNumber',
      'phoneVerifiedAt',
      'phoneVerifiedNumber',
      'profilePicture',
      'pendingEmail',
      'emailVerificationToken',
      'passwordResetToken',
      'mfaSecret',
      'mfaEnabledAt',
      'referralCode',
    ] as const) {
      expect(plan[field]).toBeNull();
    }
  });

  it('keeps no contact detail on an address an order still points at', () => {
    expect(ANONYMISED_ADDRESS).toMatchObject({ recipientName: null, phone: null, ghanaPostGps: null, latitude: null });
    expect(ANONYMISED_ADDRESS.street).toBe('[removed]');
  });
});
