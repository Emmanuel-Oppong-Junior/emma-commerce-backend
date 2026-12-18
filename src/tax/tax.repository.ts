import { Injectable, NotFoundException } from '@nestjs/common';
import { conflict, Refusal } from '../commons/refusals';
import { Prisma, Tax } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PriceChangeOrigin } from '../price-history/price-change';
import { insertRepricedChanges } from '../price-history/price-history.repository';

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
    return this.prisma.tax.findMany({ orderBy: { name: 'asc' } });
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
    // Bound as a Decimal and cast to numeric so the multiply and ROUND stay exact decimal arithmetic, never float8.
    // FOR UPDATE makes the old price the committed one when another transaction changed it first.
    await db.$executeRaw`
      WITH target AS (
        SELECT v."id", v."price" AS "oldPrice", ROUND(v."basePrice" * ${totalRate.plus(1)}::numeric, 2) AS "newPrice"
        FROM "Variant" v
        JOIN "Product" p ON p.id = v."productId"
        WHERE p."isTaxable" = true AND v."basePrice" IS NOT NULL
        FOR UPDATE OF v
      ), repriced AS (
        UPDATE "Variant" v SET "price" = t."newPrice", "updatedAt" = now()
        FROM target t
        WHERE v."id" = t."id" AND t."oldPrice" IS DISTINCT FROM t."newPrice"
        RETURNING v."id", t."oldPrice", t."newPrice"
      )
      ${insertRepricedChanges(origin)}
    `;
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
