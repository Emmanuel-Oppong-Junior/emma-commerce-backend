import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class MfaRepository {
  constructor(private readonly prisma: PrismaService) {}

  findMfaState(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, mfaSecret: true, mfaEnabledAt: true, mfaLastUsedStep: true },
    });
  }

  async findIssuerName(): Promise<string> {
    const store = await this.prisma.store.findUniqueOrThrow({
      where: { singleton: true },
      select: { tradingName: true },
    });
    return store.tradingName;
  }

  /** Stores a new, not yet confirmed secret; refuses (false) if MFA is already enabled. */
  async savePendingSecret(userId: string, sealedSecret: string): Promise<boolean> {
    const { count } = await this.prisma.user.updateMany({
      where: { id: userId, mfaEnabledAt: null },
      data: { mfaSecret: sealedSecret, mfaLastUsedStep: null },
    });
    return count === 1;
  }

  /**
   * Records `step` as used if it is newer than the last used one. Two requests with the same code race on the row
   * lock and only one matches, so a code is accepted at most once.
   */
  async claimTimeStep(userId: string, step: number, db: Prisma.TransactionClient = this.prisma): Promise<boolean> {
    const { count } = await db.user.updateMany({
      where: { id: userId, OR: [{ mfaLastUsedStep: null }, { mfaLastUsedStep: { lt: step } }] },
      data: { mfaLastUsedStep: step },
    });
    return count === 1;
  }

  /** Marks an unused recovery code used, exactly once. */
  async consumeRecoveryCode(userId: string, codeHash: string): Promise<boolean> {
    const { count } = await this.prisma.mfaRecoveryCode.updateMany({
      where: { userId, codeHash, usedAt: null },
      data: { usedAt: new Date() },
    });
    return count === 1;
  }

  /** Turns MFA on and replaces any earlier recovery codes, only if the user is still in the pending state. */
  async enable(tx: Prisma.TransactionClient, userId: string, codeHashes: string[], enabledAt: Date): Promise<boolean> {
    const { count } = await tx.user.updateMany({
      where: { id: userId, mfaEnabledAt: null, mfaSecret: { not: null } },
      data: { mfaEnabledAt: enabledAt },
    });
    if (count !== 1) return false;
    await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
    await tx.mfaRecoveryCode.createMany({ data: codeHashes.map((codeHash) => ({ userId, codeHash })) });
    return true;
  }

  /** Locks the user row and reads their MFA state and staff role (null for a customer); null if there is no such user. */
  async lockResetTarget(tx: Prisma.TransactionClient, userId: string) {
    await tx.$queryRaw`SELECT 1 AS locked FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, mfaEnabledAt: true, storeMemberships: { select: { role: true }, take: 1 } },
    });
    if (!user) return null;
    return {
      id: user.id,
      email: user.email,
      mfaEnabledAt: user.mfaEnabledAt,
      role: user.storeMemberships[0]?.role ?? null,
    };
  }

  /** Turns MFA off, deletes the recovery codes and revokes every refresh token, so the user enrols again at next sign-in. */
  async disable(tx: Prisma.TransactionClient, userId: string) {
    await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
    await tx.refreshToken.updateMany({ where: { userId, revoked: false }, data: { revoked: true } });
    return tx.user.update({
      where: { id: userId },
      data: { mfaSecret: null, mfaEnabledAt: null, mfaLastUsedStep: null },
    });
  }

  /** Replaces every recovery code, used or not, only while MFA is on. */
  async replaceRecoveryCodes(tx: Prisma.TransactionClient, userId: string, codeHashes: string[]): Promise<boolean> {
    const [enabled] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "User" WHERE id = ${userId} AND "mfaEnabledAt" IS NOT NULL FOR UPDATE`;
    if (!enabled) return false;
    await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
    await tx.mfaRecoveryCode.createMany({ data: codeHashes.map((codeHash) => ({ userId, codeHash })) });
    return true;
  }
}
