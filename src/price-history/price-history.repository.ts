import { Injectable } from '@nestjs/common';
import { PriceChange, PriceChangeField, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { FieldChange, PriceChangeOrigin } from './price-change';

export interface PriceChangeFilter {
  variantId?: string;
  productId?: string;
  from?: Date;
  to?: Date;
}

/** Variants a bulk reprice updates per statement, so its id list stays far below every bind-parameter limit. */
export const REPRICE_UPDATE_BATCH = 1_000;

interface RepricedVariant {
  id: string;
  oldPrice: Prisma.Decimal | null;
  newPrice: Prisma.Decimal;
}

/** Appends the changes in the store currency, on the caller's transaction. A missing store row fails it. */
async function recordChanges(
  db: Prisma.TransactionClient,
  changes: (FieldChange & { variantId: string })[],
  origin: PriceChangeOrigin,
): Promise<void> {
  const { currency } = await db.store.findUniqueOrThrow({ where: { singleton: true }, select: { currency: true } });
  await db.priceChange.createMany({ data: changes.map((change) => ({ ...change, currency, ...origin })) });
}

/**
 * Sets price = basePrice × (1 + totalRate), rounded half-up to the pesewa like taxInclusivePrice, on the variants
 * `scope` selects (a condition on "Variant" columns) that have a basePrice, and records a PRICE change for each price
 * that moved. Their rows are locked first, so each old price is the committed one and the update changes exactly the
 * variants recorded. Statements every database runs (ADR-0018 §7): no data-modifying CTE, RETURNING or UPDATE ... FROM.
 */
export async function repriceFromBasePrice(
  db: Prisma.TransactionClient,
  scope: Prisma.Sql,
  totalRate: Prisma.Decimal,
  origin: PriceChangeOrigin,
): Promise<void> {
  // Exact decimal arithmetic on both databases, never a float: rates are Decimal(9, 6), so (1 + their sum) fits.
  const newPrice = Prisma.sql`ROUND("basePrice" * CAST(${totalRate.plus(1)} AS DECIMAL(20, 6)), 2)`;
  const variants = await db.$queryRaw<RepricedVariant[]>(Prisma.sql`
    SELECT "id", "price" AS "oldPrice", ${newPrice} AS "newPrice" FROM "Variant"
    WHERE ${scope} AND "basePrice" IS NOT NULL
    ORDER BY "id"
    FOR UPDATE`);
  const moved = variants.filter(({ oldPrice, newPrice }) => oldPrice === null || !oldPrice.equals(newPrice));
  if (moved.length === 0) return;
  for (let start = 0; start < moved.length; start += REPRICE_UPDATE_BATCH) {
    const ids = moved.slice(start, start + REPRICE_UPDATE_BATCH).map(({ id }) => id);
    await db.$executeRaw(Prisma.sql`
      UPDATE "Variant" SET "price" = ${newPrice}, "updatedAt" = CURRENT_TIMESTAMP(3)
      WHERE "id" IN (${Prisma.join(ids)})`);
  }
  await recordChanges(
    db,
    moved.map(({ id, oldPrice, newPrice }) => ({
      variantId: id,
      field: PriceChangeField.PRICE,
      oldValue: oldPrice,
      newValue: newPrice,
    })),
    origin,
  );
}

@Injectable()
export class PriceHistoryRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Appends one row per change (at least one) of the variant, in the store currency, on the caller's transaction. */
  async append(
    tx: Prisma.TransactionClient,
    variantId: string,
    changes: FieldChange[],
    origin: PriceChangeOrigin,
  ): Promise<void> {
    await recordChanges(
      tx,
      changes.map((change) => ({ variantId, ...change })),
      origin,
    );
  }

  async findPage(filter: PriceChangeFilter, page: { take: number; after?: string }): Promise<[PriceChange[], number]> {
    const where: Prisma.PriceChangeWhereInput = {
      variantId: filter.variantId,
      ...(filter.productId && { variant: { productId: filter.productId } }),
      ...((filter.from || filter.to) && { createdAt: { gte: filter.from, lt: filter.to } }),
    };
    return Promise.all([
      this.prisma.priceChange.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: page.take,
        ...(page.after && { cursor: { id: page.after }, skip: 1 }),
      }),
      this.prisma.priceChange.count({ where }),
    ]);
  }
}
