import { badRequest, forbidden, Refusal } from '../../commons/refusals';
import { Role } from '../../generated/prisma/client';
import { OWNER_ONLY_PERMISSIONS, OWNER_ROLE_KEY } from './permissions';
import { effectivePermissions, StaffAccess, StaffRoleGrant } from './staff-access';

/** Only an Owner may act on an Owner account or grant the Owner role. */
export const OWNER_ONLY = 'OWNER_ONLY';

type RoleShape = Pick<StaffRoleGrant, 'key' | 'permissions'>;

function missingPermissions(actor: StaffAccess, permissions: readonly string[]): string[] {
  return permissions.filter((permission) => !actor.permissions.has(permission as never));
}

/**
 * Rules for touching a staff account (IAM-10/USR-03): staff.manage is needed, only an Owner may act on an Owner, and
 * nobody may act on staff holding a permission the actor lacks. Customers (no role) need nothing beyond the guard.
 */
export function assertMayManageStaff(actor: StaffAccess, target: RoleShape | null | undefined, action: string): void {
  if (!target) return;
  if (!actor.permissions.has('staff.manage')) {
    throw forbidden(
      Refusal.MISSING_PERMISSION,
      `Staff accounts can only be ${action} by someone with the staff.manage permission`,
      { permissions: ['staff.manage'] },
    );
  }
  if (target.key === OWNER_ROLE_KEY && actor.roleKey !== OWNER_ROLE_KEY) {
    throw forbidden(OWNER_ONLY, `Owner accounts can only be ${action} by an Owner`);
  }
  const missing = missingPermissions(actor, effectivePermissions(target));
  if (missing.length > 0) {
    throw forbidden(
      Refusal.MISSING_PERMISSION,
      `Staff with permissions you do not hold cannot be ${action} by you: ${missing.join(', ')}`,
      { permissions: missing },
    );
  }
}

/** No privilege escalation: the actor may only grant a role whose permissions they all hold, and only an Owner grants Owner. */
export function assertMayGrantRole(actor: StaffAccess, role: RoleShape): void {
  if (!actor.permissions.has('staff.manage')) {
    throw forbidden(Refusal.MISSING_PERMISSION, 'Assigning staff roles needs the staff.manage permission', {
      permissions: ['staff.manage'],
    });
  }
  if (role.key === OWNER_ROLE_KEY && actor.roleKey !== OWNER_ROLE_KEY) {
    throw forbidden(OWNER_ONLY, 'Only an Owner can assign the Owner role');
  }
  assertHoldsPermissions(actor, effectivePermissions(role), `assign the ${role.key} role`);
}

/** Custom roles may only contain permissions the actor holds, before and after the change. */
export function assertHoldsPermissions(actor: StaffAccess, permissions: readonly string[], action: string): void {
  const missing = missingPermissions(actor, permissions);
  if (missing.length > 0) {
    throw forbidden(Refusal.MISSING_PERMISSION, `You cannot ${action}: you do not hold ${missing.join(', ')}`, {
      permissions: missing,
    });
  }
}

/** A custom role holding an Owner-only permission must require two-factor authentication (UAT-123). */
export function assertOwnerOnlyPermissionsNeedMfa(role: Pick<StaffRoleGrant, 'permissions' | 'mfaRequired'>): void {
  if (role.mfaRequired) return;
  const ownerOnly = role.permissions.filter((permission) => OWNER_ONLY_PERMISSIONS.includes(permission as never));
  if (ownerOnly.length > 0) {
    throw badRequest(
      'OWNER_ONLY_PERMISSION_NEEDS_MFA',
      `A role holding ${ownerOnly.join(', ')} must require two-factor authentication (mfaRequired: true)`,
      { permissions: ownerOnly },
    );
  }
}

/** The legacy User.role kept in step for old clients: Owner -> SUPER_ADMIN, any other staff role -> ADMIN, none -> USER. */
export function legacyRoleFor(roleKey: string | null | undefined): Role {
  if (!roleKey) return Role.USER;
  return roleKey === OWNER_ROLE_KEY ? Role.SUPER_ADMIN : Role.ADMIN;
}
