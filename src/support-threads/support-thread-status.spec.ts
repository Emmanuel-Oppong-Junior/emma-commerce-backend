import { SupportThreadStatus } from '../generated/prisma/client';
import { hasUnreadReply, nextSupportThreadStatus, staffDisplayName } from './support-thread-status';

const { OPEN, AWAITING_CUSTOMER, CLOSED } = SupportThreadStatus;

describe('nextSupportThreadStatus', () => {
  it.each([
    [OPEN, 'CUSTOMER_MESSAGE', { status: OPEN }],
    [AWAITING_CUSTOMER, 'CUSTOMER_MESSAGE', { status: OPEN }],
    [CLOSED, 'CUSTOMER_MESSAGE', { status: OPEN }],
    [OPEN, 'STAFF_REPLY', { status: AWAITING_CUSTOMER }],
    [AWAITING_CUSTOMER, 'STAFF_REPLY', { status: AWAITING_CUSTOMER }],
    [CLOSED, 'STAFF_REPLY', { refusal: 'SUPPORT_THREAD_CLOSED' }],
    [OPEN, 'CLOSE', { status: CLOSED }],
    [AWAITING_CUSTOMER, 'CLOSE', { status: CLOSED }],
    [CLOSED, 'CLOSE', { refusal: 'SUPPORT_THREAD_CLOSED' }],
    [CLOSED, 'REOPEN', { status: OPEN }],
    [OPEN, 'REOPEN', { refusal: 'SUPPORT_THREAD_NOT_CLOSED' }],
    [AWAITING_CUSTOMER, 'REOPEN', { refusal: 'SUPPORT_THREAD_NOT_CLOSED' }],
  ] as const)('%s + %s -> %j', (status, action, expected) => {
    expect(nextSupportThreadStatus(status, action)).toEqual(expected);
  });
});

describe('hasUnreadReply', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 16, 10, minute));

  it('is false without a staff message', () => {
    expect(hasUnreadReply({ lastStaffMessageAt: null, customerReadAt: null })).toBe(false);
  });

  it('is true for a staff message never read or newer than the read marker', () => {
    expect(hasUnreadReply({ lastStaffMessageAt: at(5), customerReadAt: null })).toBe(true);
    expect(hasUnreadReply({ lastStaffMessageAt: at(5), customerReadAt: at(4) })).toBe(true);
  });

  it('is false once read after the last staff message', () => {
    expect(hasUnreadReply({ lastStaffMessageAt: at(5), customerReadAt: at(5) })).toBe(false);
    expect(hasUnreadReply({ lastStaffMessageAt: at(5), customerReadAt: at(6) })).toBe(false);
  });
});

describe('staffDisplayName', () => {
  it("shows only the staff member's first name", () => {
    expect(staffDisplayName('  Ama   Serwaa Mensah ', 'Emma Electronics')).toBe('Ama');
  });

  it("falls back to the store's name when the staff member has none", () => {
    expect(staffDisplayName(null, 'Emma Electronics')).toBe('Emma Electronics');
    expect(staffDisplayName('   ', ' Emma Electronics ')).toBe('Emma Electronics');
    expect(staffDisplayName(null, '')).toBe('Store');
  });
});
