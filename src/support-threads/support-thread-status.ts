import { SupportThreadStatus } from '../generated/prisma/client';

export type SupportThreadAction = 'CUSTOMER_MESSAGE' | 'STAFF_REPLY' | 'CLOSE' | 'REOPEN';

export const SUPPORT_THREAD_CLOSED = 'SUPPORT_THREAD_CLOSED';
export const SUPPORT_THREAD_NOT_CLOSED = 'SUPPORT_THREAD_NOT_CLOSED';

export type SupportThreadRefusal = typeof SUPPORT_THREAD_CLOSED | typeof SUPPORT_THREAD_NOT_CLOSED;

/**
 * Where a thread goes on each action: a customer message (re)opens it for staff, a staff reply hands it to the customer,
 * either side closes it, staff reopen it. Staff cannot reply to a closed thread without reopening it.
 */
export function nextSupportThreadStatus(
  status: SupportThreadStatus,
  action: SupportThreadAction,
): { status: SupportThreadStatus } | { refusal: SupportThreadRefusal } {
  switch (action) {
    case 'CUSTOMER_MESSAGE':
      return { status: SupportThreadStatus.OPEN };
    case 'STAFF_REPLY':
      return status === SupportThreadStatus.CLOSED
        ? { refusal: SUPPORT_THREAD_CLOSED }
        : { status: SupportThreadStatus.AWAITING_CUSTOMER };
    case 'CLOSE':
      return status === SupportThreadStatus.CLOSED
        ? { refusal: SUPPORT_THREAD_CLOSED }
        : { status: SupportThreadStatus.CLOSED };
    case 'REOPEN':
      return status === SupportThreadStatus.CLOSED
        ? { status: SupportThreadStatus.OPEN }
        : { refusal: SUPPORT_THREAD_NOT_CLOSED };
  }
}

/** Whether the customer has a staff message they have not marked read. */
export function hasUnreadReply(thread: { lastStaffMessageAt: Date | null; customerReadAt: Date | null }): boolean {
  if (!thread.lastStaffMessageAt) return false;
  return !thread.customerReadAt || thread.lastStaffMessageAt > thread.customerReadAt;
}

const MAX_DISPLAY_NAME_LENGTH = 100;

/** What a customer sees as the author of a staff message: the first name only, else the store's name. */
export function staffDisplayName(staffName: string | null | undefined, storeName: string): string {
  const first = staffName?.trim().split(/\s+/)[0];
  return (first || storeName.trim() || 'Store').slice(0, MAX_DISPLAY_NAME_LENGTH);
}
