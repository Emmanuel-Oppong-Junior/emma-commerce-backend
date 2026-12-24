import { plainToInstance, Transform } from 'class-transformer';
import { IsEmail, IsString, Length, validate } from 'class-validator';
import { PrismaClient, Role } from '../generated/prisma/client';
import { TransactionLocks } from '../prisma/dialects/transaction-locks';
import { MeetsPasswordPolicy } from '../iam/authentication/password-policy';
import { OWNER_ROLE_KEY } from '../iam/authorization/permissions';
import { OWNERS_LOCK } from '../users/staff/staff.repository';

export class OwnerBootstrapInput {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail({}, { message: 'OWNER_EMAIL must be a valid email address' })
  email: string;

  @MeetsPasswordPolicy()
  password: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(2, 50, { message: 'OWNER_NAME must be 2-50 characters' })
  name: string;
}

export class OwnerBootstrapRefused extends Error {}

/** The checked input, or the reasons it is refused (never echoing the password). */
export async function parseOwnerBootstrapInput(raw: Record<string, unknown>): Promise<OwnerBootstrapInput> {
  const input = plainToInstance(OwnerBootstrapInput, raw);
  const errors = await validate(input);
  if (errors.length > 0) {
    const messages = errors.flatMap((error) => Object.values(error.constraints ?? {}));
    throw new OwnerBootstrapRefused(messages.join('; '));
  }
  return input;
}

/**
 * Creates the store's first Owner (P10-A.2, UAT-069) and nothing else: no catalogue, no sample data. Refused once the
 * store has an Owner or when the email already has an account, so it never takes over an existing user. The Owner
 * enrols two-factor authentication at first staff use, like every Owner.
 */
export async function bootstrapOwner(
  prisma: PrismaClient,
  input: OwnerBootstrapInput,
  hashPassword: (password: string) => Promise<string>,
): Promise<{ userId: string }> {
  const password = await hashPassword(input.password);
  return prisma.$transaction(async (tx) => {
    await TransactionLocks.lock(tx, { hashtext: OWNERS_LOCK });
    if ((await tx.storeMembership.count({ where: { role: { key: OWNER_ROLE_KEY } } })) > 0) {
      throw new OwnerBootstrapRefused('The store already has an Owner; add staff from the admin instead');
    }
    if (await tx.user.findUnique({ where: { email: input.email }, select: { id: true } })) {
      throw new OwnerBootstrapRefused(`An account with the email ${input.email} already exists`);
    }
    const [store, ownerRole] = await Promise.all([
      tx.store.findFirstOrThrow({ where: { singleton: true }, select: { id: true } }),
      tx.staffRole.findUniqueOrThrow({ where: { key: OWNER_ROLE_KEY }, select: { id: true } }),
    ]);
    const owner = await tx.user.create({
      // The operator typed this address on the server; it is the store's own and counts as verified (UAT-126).
      data: {
        email: input.email,
        name: input.name,
        password,
        role: Role.SUPER_ADMIN,
        isActive: true,
        emailVerifiedAt: new Date(),
      },
    });
    await tx.storeMembership.create({ data: { userId: owner.id, storeId: store.id, roleId: ownerRole.id } });
    await tx.auditLog.create({
      data: {
        entity: 'User',
        entityId: owner.id,
        action: 'BOOTSTRAP_OWNER',
        details: { email: owner.email, role: OWNER_ROLE_KEY },
      },
    });
    return { userId: owner.id };
  });
}
