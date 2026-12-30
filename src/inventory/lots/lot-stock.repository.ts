import { Injectable } from '@nestjs/common';
import { Lot, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { insertIfMissing } from '../../prisma/dialects/insert-if-missing';
import { integerResult, RawBoolean } from '../../prisma/dialects/raw-results';
import { rowLock } from '../../prisma/dialects/row-locks';
import { StockCounts } from '../stock';
import { ExpiredLotUnits, ExpiringLotRow, LotQuantity, LotUnits } from './lots';
import { UNDISPATCHED_RESERVED_UNITS } from '../awaiting-dispatch';

type Db = Prisma.TransactionClient;

/**
 * Units of lots expired by `now` at the StockLevel row aliased `level` (0 for an untracked variant): on hand, never
 * sellable. Placement, checkout and customer availability subtract it, so a lot that expired since the last
 * expiry-job run is not sold. An integer expression of any type: a query returning it wraps it in integerResult.
 */
export function expiredLotUnitsSql(level: string, now: Date): Prisma.Sql {
  const alias = Prisma.raw(`"${level}"`);
  return Prisma.sql`COALESCE((
    SELECT SUM(ls."onHand") FROM "LotStock" ls JOIN "Lot" lt ON lt."id" = ls."lotId"
    WHERE lt."variantId" = ${alias}."variantId" AND ls."locationId" = ${alias}."locationId"
      AND lt."expiresAt" <= ${now}
  ), 0)`;
}

/** Units of the variants' lots expired by `now`, per location holding some (one query for a whole cart). */
export function findExpiredLotUnits(db: Db, variantIds: readonly string[], now: Date): Promise<ExpiredLotUnits[]> {
  if (variantIds.length === 0) return Promise.resolve([]);
  return db.$queryRaw<ExpiredLotUnits[]>`
    SELECT lt."variantId", ls."locationId", ${integerResult(Prisma.sql`SUM(ls."onHand")`)} AS "units"
    FROM "LotStock" ls JOIN "Lot" lt ON lt."id" = ls."lotId"
    WHERE lt."variantId" IN (${Prisma.join([...variantIds])}) AND ls."onHand" > 0 AND lt."expiresAt" <= ${now}
    GROUP BY lt."variantId", ls."locationId"`;
}

export interface ExpiringFilter {
  before: Date;
  locationId?: string;
  categoryId?: string;
}

/** A lot of a variant with its units at each location that holds some. */
export type LotWithStock = Lot & { stock: { locationId: string; onHand: number; location: { name: string } }[] };

/** Data access for lots and their per-location units; writes run on the caller's transaction. */
@Injectable()
export class LotStockRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Whether the variant's product tracks lots, read with a share lock on the product row: switching tracking takes
   * that row for update and refuses while stock exists, so a stock change and a switch cannot interleave.
   */
  async isTracked(db: Db, variantId: string): Promise<boolean> {
    const [row] = await db.$queryRaw<{ trackLots: RawBoolean }[]>`
      SELECT p."trackLots" FROM "Product" p
      WHERE p."id" = (SELECT v."productId" FROM "Variant" v WHERE v."id" = ${variantId})
      ${rowLock('share')}`;
    return Boolean(row?.trackLots);
  }

  /** Locks the product row before tracking is switched (see isTracked). */
  async lockProduct(db: Db, productId: string): Promise<{ trackLots: boolean } | null> {
    const [row] = await db.$queryRaw<{ trackLots: RawBoolean }[]>`
      SELECT "trackLots" FROM "Product" WHERE "id" = ${productId} FOR UPDATE`;
    return row ? { trackLots: Boolean(row.trackLots) } : null;
  }

  /** Locks the level row; lots are always locked after their level, so stock changes cannot deadlock. */
  async lockLevel(db: Db, variantId: string, locationId: string): Promise<StockCounts | null> {
    const [row] = await db.$queryRaw<StockCounts[]>`
      SELECT "onHand", "reserved" FROM "StockLevel"
      WHERE "variantId" = ${variantId} AND "locationId" = ${locationId}
      FOR UPDATE`;
    return row ?? null;
  }

  /**
   * The variant's lots holding units at the location, their units locked until the transaction ends. The lot rows are
   * read in subqueries, so they stay unlocked on MySQL too (foreign key checks of new movements read them).
   */
  async lockLots(db: Db, variantId: string, locationId: string): Promise<LotUnits[]> {
    return db.$queryRaw<LotUnits[]>`
      SELECT ls."lotId",
             (SELECT lt."expiresAt" FROM "Lot" lt WHERE lt."id" = ls."lotId") AS "expiresAt",
             (SELECT lt."createdAt" FROM "Lot" lt WHERE lt."id" = ls."lotId") AS "createdAt",
             ls."onHand"
      FROM "LotStock" ls
      WHERE ls."lotId" IN (SELECT lt."id" FROM "Lot" lt WHERE lt."variantId" = ${variantId})
        AND ls."locationId" = ${locationId} AND ls."onHand" > 0
      ORDER BY ls."id"
      FOR UPDATE`;
  }

  /** The variant's lots holding units at the location, without locking them. */
  async findLots(db: Db, variantId: string, locationId: string): Promise<LotUnits[]> {
    return db.$queryRaw<LotUnits[]>`
      SELECT ls."lotId", lt."expiresAt", lt."createdAt", ls."onHand"
      FROM "LotStock" ls JOIN "Lot" lt ON lt."id" = ls."lotId"
      WHERE lt."variantId" = ${variantId} AND ls."locationId" = ${locationId} AND ls."onHand" > 0`;
  }

  /** Creates the lot's units row at the location if missing; callers change it next (applyLotDelta). */
  async ensureLotStock(db: Db, lotId: string, locationId: string): Promise<void> {
    await db.$executeRaw(
      insertIfMissing(
        Prisma.sql`"LotStock" ("id", "lotId", "locationId", "updatedAt")`,
        Prisma.sql`VALUES (${`${lotId}_${locationId}`}, ${lotId}, ${locationId}, CURRENT_TIMESTAMP(3))`,
        { key: ['lotId', 'locationId'], thenUpdate: true },
      ),
    );
  }

  /** Moves the lot's units at the location by `delta` unless that takes them below zero; false when refused. */
  async applyLotDelta(db: Db, lotId: string, locationId: string, delta: number): Promise<boolean> {
    const changed = await db.$executeRaw`
      UPDATE "LotStock" SET "onHand" = "onHand" + ${delta}, "updatedAt" = CURRENT_TIMESTAMP(3)
      WHERE "lotId" = ${lotId} AND "locationId" = ${locationId} AND "onHand" + ${delta} >= 0`;
    return changed === 1;
  }

  async findLot(db: Db, variantId: string, lotNumber: string): Promise<Lot | null> {
    return db.lot.findUnique({ where: { variantId_lotNumber: { variantId, lotNumber } } });
  }

  /**
   * Creates the lot unless a concurrent receipt just did; returns the stored lot either way. On MySQL an existing lot
   * stays share-locked only: sales of it insert movements whose foreign key checks read it.
   */
  async insertLot(
    db: Db,
    lot: { variantId: string; lotNumber: string; expiresAt: Date; manufacturedAt: Date | null },
  ): Promise<Lot> {
    await db.$executeRaw(
      insertIfMissing(
        Prisma.sql`"Lot" ("id", "variantId", "lotNumber", "expiresAt", "manufacturedAt")`,
        Prisma.sql`VALUES (${`lot_${lot.variantId}_${lot.lotNumber}`}, ${lot.variantId}, ${lot.lotNumber},
                           ${lot.expiresAt}, ${lot.manufacturedAt})`,
        { key: ['variantId', 'lotNumber'] },
      ),
    );
    return db.lot.findUniqueOrThrow({
      where: { variantId_lotNumber: { variantId: lot.variantId, lotNumber: lot.lotNumber } },
    });
  }

  async lotOnHandAt(db: Db, lotId: string, locationId: string): Promise<number> {
    const row = await db.lotStock.findUnique({ where: { lotId_locationId: { lotId, locationId } } });
    return row?.onHand ?? 0;
  }

  /**
   * The lots an order's sales of the variant drew from, with the units not yet put back (by a cancellation or by a
   * return restock of one of its return requests) as `onHand`; only lots with some left.
   */
  async orderLotDraws(db: Db, orderId: string, variantId: string): Promise<LotUnits[]> {
    return db.$queryRaw<LotUnits[]>`
      SELECT m."lotId", lt."expiresAt", lt."createdAt", ${integerResult(Prisma.sql`-SUM(m."onHandDelta")`)} AS "onHand"
      FROM "StockMovement" m JOIN "Lot" lt ON lt."id" = m."lotId"
      WHERE m."variantId" = ${variantId} AND m."reason" IN ('SALE', 'RETURN_RESTOCK')
        AND ((m."refType" = 'Order' AND m."refId" = ${orderId})
          OR (m."refType" = 'ReturnRequest'
              AND m."refId" IN (SELECT "id" FROM "ReturnRequest" WHERE "orderId" = ${orderId})))
      GROUP BY m."lotId", lt."expiresAt", lt."createdAt"
      HAVING -SUM(m."onHandDelta") > 0`;
  }

  /** The lots a transfer's dispatch took of the variant, with their units. */
  async transferLots(
    db: Db,
    transferId: string,
    variantId: string,
    sourceLocationId: string,
  ): Promise<(LotQuantity & { expiresAt: Date; createdAt: Date })[]> {
    return db.$queryRaw<(LotQuantity & { expiresAt: Date; createdAt: Date })[]>`
      SELECT m."lotId", lt."expiresAt", lt."createdAt", ${integerResult(Prisma.sql`-SUM(m."onHandDelta")`)} AS "quantity"
      FROM "StockMovement" m JOIN "Lot" lt ON lt."id" = m."lotId"
      WHERE m."refType" = 'StockTransfer' AND m."refId" = ${transferId} AND m."variantId" = ${variantId}
        AND m."locationId" = ${sourceLocationId} AND m."reason" = 'TRANSFER' AND m."onHandDelta" < 0
      GROUP BY m."lotId", lt."expiresAt", lt."createdAt"`;
  }

  /** The variant's lot with the latest expiry (ties: the newest), where a stock-take surplus goes; null if none. */
  async latestExpiringLot(db: Db, variantId: string): Promise<Lot | null> {
    return db.lot.findFirst({ where: { variantId }, orderBy: [{ expiresAt: 'desc' }, { createdAt: 'desc' }] });
  }

  /**
   * The product's stock that would be stranded by switching lot tracking: on hand anywhere, dispatched on transfers
   * not yet received, and sold online but not dispatched (a cancellation would put it back on hand).
   */
  async trackingChangeStock(
    db: Db,
    productId: string,
  ): Promise<{ onHand: number; inTransit: number; awaitingDispatch: number }> {
    const [row] = await db.$queryRaw<{ onHand: number; inTransit: number; awaitingDispatch: number }[]>`
      SELECT
        ${integerResult(Prisma.sql`(
          SELECT COALESCE(SUM(sl."onHand"), 0) FROM "StockLevel" sl JOIN "Variant" v ON v."id" = sl."variantId"
          WHERE v."productId" = ${productId})`)} AS "onHand",
        ${integerResult(Prisma.sql`(
          SELECT COALESCE(SUM(tl."quantity"), 0) FROM "StockTransferLine" tl
          JOIN "StockTransfer" t ON t."id" = tl."transferId" JOIN "Variant" v ON v."id" = tl."variantId"
          WHERE v."productId" = ${productId} AND t."status" = 'DISPATCHED')`)} AS "inTransit",
        ${integerResult(Prisma.sql`(
          SELECT COALESCE(SUM(${UNDISPATCHED_RESERVED_UNITS}), 0) FROM "StockReservation" r
          JOIN "Order" o ON o."id" = r."orderId" JOIN "Variant" v ON v."id" = r."variantId"
          WHERE v."productId" = ${productId} AND r."status" = 'CONSUMED'
            AND o."status" IN ('CONFIRMED', 'IN_FULFILMENT', 'PAYMENT_REVIEW'))`)} AS "awaitingDispatch"`;
    return row;
  }

  /** Every (variant, location) holding units of a lot that has expired by `now`. */
  async findExpiredStock(db: Db, now: Date): Promise<{ variantId: string; locationId: string }[]> {
    return db.$queryRaw<{ variantId: string; locationId: string }[]>`
      SELECT DISTINCT lt."variantId", ls."locationId"
      FROM "LotStock" ls JOIN "Lot" lt ON lt."id" = ls."lotId"
      WHERE ls."onHand" > 0 AND lt."expiresAt" <= ${now}
      ORDER BY lt."variantId", ls."locationId"`;
  }

  /** Lots with units on hand that expire before `filter.before` (expired ones included), one row per location. */
  async findExpiringRows(filter: ExpiringFilter): Promise<ExpiringLotRow[]> {
    return this.prisma.$queryRaw<ExpiringLotRow[]>`
      SELECT lt."id" AS "lotId", lt."lotNumber", lt."expiresAt", lt."manufacturedAt", lt."createdAt" AS "lotCreatedAt",
             v."id" AS "variantId", v."sku", p."id" AS "productId", p."name" AS "productName", v."price", v."costPrice",
             l."id" AS "locationId", l."name" AS "locationName", ls."onHand"
      FROM "LotStock" ls
      JOIN "Lot" lt ON lt."id" = ls."lotId"
      JOIN "Variant" v ON v."id" = lt."variantId"
      JOIN "Product" p ON p."id" = v."productId"
      JOIN "StockLocation" l ON l."id" = ls."locationId"
      WHERE ls."onHand" > 0 AND lt."expiresAt" < ${filter.before}
        ${filter.locationId ? Prisma.sql`AND ls."locationId" = ${filter.locationId}` : Prisma.empty}
        ${filter.categoryId ? Prisma.sql`AND p."categoryId" = ${filter.categoryId}` : Prisma.empty}
      ORDER BY lt."expiresAt", lt."createdAt", l."name"`;
  }

  /** The variant's lots, soonest expiry first, with their units at each location holding some. */
  async findVariantLots(variantId: string): Promise<LotWithStock[]> {
    return this.prisma.lot.findMany({
      where: { variantId },
      include: {
        stock: {
          where: { onHand: { gt: 0 } },
          select: { locationId: true, onHand: true, location: { select: { name: true } } },
          orderBy: { location: { name: 'asc' } },
        },
      },
      orderBy: [{ expiresAt: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async findLotsByIds(ids: readonly string[]): Promise<Lot[]> {
    return this.prisma.lot.findMany({ where: { id: { in: [...ids] } } });
  }
}
