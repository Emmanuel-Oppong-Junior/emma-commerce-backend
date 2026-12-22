import { Permission } from '../../src/iam/authorization/permissions';
import { StaffAccess, staffAccessFor } from '../../src/iam/authorization/staff-access';

/** The Manager role as the migrations seed it: what the legacy ADMIN role could do, plus order.fulfil (P1-O.2). */
export const MANAGER_PERMISSIONS: Permission[] = [
  'catalog.product.read',
  'catalog.product.write',
  'catalog.price.write',
  'catalog.taxonomy.write',
  'catalog.media.upload',
  'catalog.import',
  'catalog.export',
  'inventory.view',
  'inventory.adjust',
  'inventory.import',
  'inventory.location.manage',
  'inventory.transfer',
  'inventory.stocktake.approve',
  'inventory.alerts',
  'inventory.cost.view',
  'purchasing.view',
  'purchasing.manage',
  'purchasing.receive',
  'order.view',
  'order.manage',
  'order.fulfil',
  'order.counter_sale',
  'delivery.override',
  'order.refund',
  'return.receive',
  'return.manage',
  'return.override',
  'payment.view',
  'payment.record',
  'payment.manage',
  'payment.dispute.manage',
  'cod.cash.manage',
  'payment.alerts',
  'promotion.manage',
  'customer.group.manage',
  'loyalty.manage',
  'pricelist.manage',
  'tax.manage',
  'shipping.manage',
  'content.view',
  'content.manage',
  'review.moderate',
  'support.message',
  'user.view',
  'user.manage',
  'staff.view',
  'report.view',
];

/** Base32 TOTP seed of staff enrolled by prepareStaffAccounts; signInWithPassword computes codes from it. */
export const TEST_TOTP_SEED = 'JBSWY3DPEHPK3PXP';

export const OWNER_ROLE = { key: 'OWNER', permissions: [] as string[], mfaRequired: true };
export const MANAGER_ROLE = { key: 'MANAGER', permissions: MANAGER_PERMISSIONS, mfaRequired: true };

export const OWNER_ACCESS: StaffAccess = staffAccessFor(OWNER_ROLE);
export const MANAGER_ACCESS: StaffAccess = staffAccessFor(MANAGER_ROLE);

export function accessWith(...permissions: Permission[]): StaffAccess {
  return staffAccessFor({ key: 'CUSTOM', permissions, mfaRequired: false });
}
