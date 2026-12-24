import type { Prisma } from '../../generated/prisma/client';
import { Permission } from './permissions';
import { effectivePermissions, withPermissionList } from './staff-access';

/**
 * Active staff whose role holds `permission` (the Owner holds every one), by id. Role permissions are a JSON array on
 * MySQL, which Prisma cannot search for an element, so the few staff accounts are filtered here.
 */
export async function activePermissionHolders(
  db: Pick<Prisma.TransactionClient, 'user'>,
  permission: Permission,
): Promise<{ id: string; email: string }[]> {
  const staff = await db.user.findMany({
    where: { isActive: true, storeMemberships: { some: {} } },
    select: {
      id: true,
      email: true,
      storeMemberships: { select: { role: { select: { key: true, permissions: true } } } },
    },
    orderBy: { id: 'asc' },
  });
  return staff
    .filter(({ storeMemberships }) =>
      storeMemberships.some(({ role }) => effectivePermissions(withPermissionList(role)).includes(permission)),
    )
    .map(({ id, email }) => ({ id, email }));
}
