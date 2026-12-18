import { Injectable, NotFoundException } from '@nestjs/common';
import { conflict, Refusal } from '../commons/refusals';
import { Address, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AddressesRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Creates the address under the user's row lock (so two creates cannot both become the default): it is the default
   * when `makeDefault` is set or the user has no default yet.
   */
  async create(data: Prisma.AddressUncheckedCreateInput, makeDefault: boolean): Promise<Address> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lockUser(tx, data.userId);
        const current = await tx.address.findFirst({ where: { userId: data.userId, isDefault: true } });
        if (current && makeDefault) await tx.address.update({ where: { id: current.id }, data: { isDefault: false } });
        return tx.address.create({ data: { ...data, isDefault: makeDefault || !current } });
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw conflict(Refusal.ALREADY_EXISTS, 'Address already exists');
      }
      throw e;
    }
  }

  async findById(id: string): Promise<Address | null> {
    return this.prisma.address.findUnique({ where: { id } });
  }

  async findByUser(userId: string): Promise<Address[]> {
    return this.prisma.address.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
  }

  /** Makes the user's address the default and the previous default an ordinary one, under the user's row lock. */
  async setDefault(userId: string, addressId: string): Promise<Address> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockUser(tx, userId);
      await tx.address.updateMany({
        where: { userId, isDefault: true, NOT: { id: addressId } },
        data: { isDefault: false },
      });
      return tx.address.update({ where: { id: addressId }, data: { isDefault: true } });
    });
  }

  async findAll(): Promise<Address[]> {
    return this.prisma.address.findMany({ orderBy: { createdAt: 'desc' } });
  }

  async update(id: string, data: Prisma.AddressUpdateInput): Promise<Address> {
    try {
      return await this.prisma.address.update({ where: { id }, data });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new NotFoundException(`Address "${id}" not found`);
      }
      throw e;
    }
  }

  /** Deletes the address; when it was the default, the user's newest remaining address takes over. */
  async delete(userId: string, id: string): Promise<Address> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lockUser(tx, userId);
        const deleted = await tx.address.delete({ where: { id } });
        if (deleted.isDefault) {
          const newest = await tx.address.findFirst({
            where: { userId },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          });
          if (newest) await tx.address.update({ where: { id: newest.id }, data: { isDefault: true } });
        }
        return deleted;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new NotFoundException(`Address "${id}" not found`);
      }
      throw e;
    }
  }

  async countByUser(userId: string): Promise<number> {
    return this.prisma.address.count({ where: { userId } });
  }

  private async lockUser(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
  }
}
