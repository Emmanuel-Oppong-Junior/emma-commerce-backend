import { Injectable } from '@nestjs/common';
import { Prisma, Role, StaffRole } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TransactionLocks } from '../../prisma/dialects/transaction-locks';
import { nameKey } from '../../prisma/dialects/name-key';
import { OWNER_ROLE_KEY } from '../../iam/authorization/permissions';
import { byName } from '../../commons/name-order';

// Every change that can drop an Owner takes this lock first, so two such changes never both pass the last-Owner check.
export const OWNERS_LOCK = 'store.owners';

/** The key that makes role names unique ignoring case and spacing. */
export function roleNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

@Injectable()
export class StaffRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findRoles(): Promise<StaffRole[]> {
    const roles = await this.prisma.staffRole.findMany();
    return roles.sort((a, b) => Number(b.isSystem) - Number(a.isSystem) || byName(a, b));
  }

  findRoleByKey(key: string, db: Prisma.TransactionClient = this.prisma): Promise<StaffRole | null> {
    return db.staffRole.findUnique({ where: { key } });
  }

  findMembers() {
    return this.prisma.storeMembership.findMany({
      include: { role: true, user: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  findMembership(userId: string, db: Prisma.TransactionClient = this.prisma) {
    return db.storeMembership.findFirst({ where: { userId }, include: { role: true } });
  }

  findRolesOfUsers(userIds: readonly string[]) {
    return this.prisma.storeMembership.findMany({
      where: { userId: { in: [...userIds] } },
      include: { role: true },
    });
  }

  /** Locks Owner changes for the rest of the transaction and counts the active Owners other than `userId`. */
  async lockOwnersAndCountOthers(tx: Prisma.TransactionClient, userId: string): Promise<number> {
    await TransactionLocks.lock(tx, { hashtext: OWNERS_LOCK });
    return tx.storeMembership.count({
      where: { userId: { not: userId }, role: { key: OWNER_ROLE_KEY }, user: { isActive: true } },
    });
  }

  /** Gives the user `role` in the store (replacing any other) and keeps the legacy User.role in step. */
  async assignRole(tx: Prisma.TransactionClient, userId: string, role: StaffRole, legacyRole: Role) {
    const store = await tx.store.findUniqueOrThrow({ where: { singleton: true }, select: { id: true } });
    await tx.user.update({ where: { id: userId }, data: { role: legacyRole } });
    return tx.storeMembership.upsert({
      where: { userId_storeId: { userId, storeId: store.id } },
      create: { userId, storeId: store.id, roleId: role.id },
      update: { roleId: role.id },
      include: { role: true, user: true },
    });
  }

  async removeRole(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    await tx.storeMembership.deleteMany({ where: { userId } });
    await tx.user.update({ where: { id: userId }, data: { role: Role.USER } });
  }

  createRole(tx: Prisma.TransactionClient, data: Prisma.StaffRoleCreateInput): Promise<StaffRole> {
    return tx.staffRole.create({ data });
  }

  updateRole(tx: Prisma.TransactionClient, id: string, data: Prisma.StaffRoleUpdateInput): Promise<StaffRole> {
    return tx.staffRole.update({ where: { id }, data });
  }

  countRoleMembers(tx: Prisma.TransactionClient, roleId: string): Promise<number> {
    return tx.storeMembership.count({ where: { roleId } });
  }

  // A membership assigned meanwhile makes the foreign key (Restrict) refuse the delete: CONFLICT, never a lost role.
  deleteRole(tx: Prisma.TransactionClient, id: string): Promise<StaffRole> {
    return tx.staffRole.delete({ where: { id } });
  }

  /** Serialises role naming, so two requests cannot both take a free name. */
  async lockRoleNames(tx: Prisma.TransactionClient): Promise<void> {
    await TransactionLocks.lock(tx, { hashtext: 'staff-role-names' });
  }

  /** Another role whose name equals this one ignoring case and spacing. */
  async findRoleNamed(
    tx: Prisma.TransactionClient,
    name: string,
    exceptId?: string,
  ): Promise<{ id: string; name: string } | null> {
    const rows = await tx.$queryRaw<{ id: string; name: string }[]>`
      SELECT id, name FROM "StaffRole"
      WHERE ${nameKey(Prisma.raw('name'))} = ${roleNameKey(name)}
        AND id <> ${exceptId ?? ''}
      LIMIT 1`;
    return rows[0] ?? null;
  }
}
