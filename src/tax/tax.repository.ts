import { Injectable, NotFoundException } from '@nestjs/common';
import { conflict, Refusal } from '../commons/refusals';
import { Prisma, Tax } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PriceChangeOrigin } from '../price-history/price-change';
import { repriceFromBasePrice } from '../price-history/price-history.repository';
import { byName } from '../commons/name-order';

@Injectable()
export class TaxRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: Prisma.TaxCreateInput, db: Prisma.TransactionClient = this.prisma): Promise<Tax> {
    try {
      return await db.tax.create({ data });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw conflict(Refusal.ALREADY_EXISTS, `Tax "${data.name}" already exists`, { fields: ['name'] });
      }
      throw e;
    }
  }

  async findById(id: string): Promise<Tax | null> {
    return this.prisma.tax.findUnique({ where: { id } });
  }

  async findAll(): Promise<Tax[]> {
    const taxes = await this.prisma.tax.findMany();
    return taxes.sort(byName);
  }

  async findActive(db: Prisma.TransactionClient = this.prisma): Promise<Tax[]> {
    return db.tax.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } });
  }

  async getTotalActiveRate(db: Prisma.TransactionClient = this.prisma): Promise<Prisma.Decimal> {
    const taxes = await db.tax.findMany({ where: { isActive: true } });
    return taxes.reduce((sum, t) => sum.plus(t.rate), new Prisma.Decimal(0));
  }

  /**
   * Sets price = basePrice × (1 + totalRate) on every variant of a taxable product, rounded like `taxInclusivePrice`,
   * and records a PriceChange for each price that moved. Variants without a basePrice keep their price (it is never
   * reverse-computed).
   */
  async repriceTaxableVariants(
    totalRate: Prisma.Decimal,
    origin: PriceChangeOrigin,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await repriceFromBasePrice(
      db,
      Prisma.sql`"productId" IN (SELECT p."id" FROM "Product" p WHERE p."isTaxable" = true)`,
      totalRate,
      origin,
    );
  }

  async update(id: string, data: Prisma.TaxUpdateInput, db: Prisma.TransactionClient = this.prisma): Promise<Tax> {
    try {
      return await db.tax.update({ where: { id }, data });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new NotFoundException(`Tax "${id}" not found`);
      }
      throw e;
    }
  }

  async delete(id: string, db: Prisma.TransactionClient = this.prisma): Promise<Tax> {
    try {
      return await db.tax.delete({ where: { id } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new NotFoundException(`Tax "${id}" not found`);
      }
      throw e;
    }
  }
}
