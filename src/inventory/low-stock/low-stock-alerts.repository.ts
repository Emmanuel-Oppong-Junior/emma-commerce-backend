import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { LowStockAlertStatus, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TransactionLocks } from '../../prisma/dialects/transaction-locks';
import { insertIfMissing } from '../../prisma/dialects/insert-if-missing';
import { integerResult, RawBoolean } from '../../prisma/dialects/raw-results';
import { Permission } from '../../iam/authorization/permissions';
import { activePermissionHolders } from '../../iam/authorization/permission-holders';
import { DEFAULT_LOW_STOCK_THRESHOLD } from '../stock';
import { DigestItem, PendingLowStockAlert } from './low-stock-digest';
import { LowStockLine } from './entities/low-stock-line.entity';

type Db = Prisma.TransactionClient;

export const LOW_STOCK_ALERTS_PERMISSION: Permission = 'inventory.alerts';

/** Pending low-stock alerts and the digests that list them; writes run on the caller's transaction. */
@Injectable()
export class LowStockAlertsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Stores the alert of one `inventory.low_stock.v1` event unless the variant already has a PENDING alert at that
   * location or the event was stored before (redelivery); nothing when the variant or location is gone. True if stored.
   */
  async recordPending(
    eventId: string,
    alert: { variantId: string; locationId: string; available: number },
  ): Promise<boolean> {
    const inserted = await this.prisma.$executeRaw(
      insertIfMissing(
        Prisma.sql`"LowStockAlert" ("id", "variantId", "locationId", "eventId", "availableAtAlert")`,
        Prisma.sql`SELECT ${randomUUID()}, v."id", l."id", ${eventId}, ${alert.available}
          FROM "Variant" v JOIN "StockLocation" l ON l."id" = ${alert.locationId}
          WHERE v."id" = ${alert.variantId}`,
      ),
    );
    return inserted === 1;
  }

  tryAdvisoryLock(db: Db, lockKey: number): Promise<boolean> {
    return TransactionLocks.tryLock(db, { id: lockKey });
  }

  /**
   * PENDING alerts, oldest first, row-locked, with the variant's available stock now summed over the active locations
   * (the rule the event uses).
   */
  async lockPending(db: Db): Promise<PendingLowStockAlert[]> {
    return db.$queryRaw<PendingLowStockAlert[]>`
      SELECT a."id", a."variantId", a."locationId",
             ${integerResult(Prisma.sql`(
               SELECT COALESCE(SUM(sl."onHand" - sl."reserved"), 0)
               FROM "StockLevel" sl JOIN "StockLocation" l ON l."id" = sl."locationId"
               WHERE sl."variantId" = a."variantId" AND l."isActive")`)} AS "available",
             ${integerResult(Prisma.sql`(
               SELECT v."lowStockThreshold" FROM "Variant" v WHERE v."id" = a."variantId")`)} AS "threshold"
      FROM "LowStockAlert" a
      WHERE a."status" = 'PENDING'
      ORDER BY a."createdAt", a."id"
      FOR UPDATE`;
  }

  async markDropped(db: Db, ids: string[], at: Date): Promise<void> {
    await db.lowStockAlert.updateMany({
      where: { id: { in: ids }, status: LowStockAlertStatus.PENDING },
      data: { status: LowStockAlertStatus.DROPPED, resolvedAt: at },
    });
  }

  async markSent(db: Db, digestId: string, alerts: { id: string; available: number }[], at: Date): Promise<void> {
    for (const alert of alerts) {
      await db.lowStockAlert.update({
        where: { id: alert.id },
        data: { status: LowStockAlertStatus.SENT, digestId, availableAtDigest: alert.available, resolvedAt: at },
      });
    }
  }

  /** Active users whose staff role holds inventory.alerts (the Owner holds every permission). */
  async alertRecipientIds(db: Db): Promise<string[]> {
    return (await activePermissionHolders(db, LOW_STOCK_ALERTS_PERMISSION)).map((user) => user.id);
  }

  /**
   * Stock levels at active locations whose available units are at or below the variant's threshold (active variants
   * of products not archived), emptiest first.
   */
  async lowStock(filter: { locationId?: string; first: number }): Promise<LowStockLine[]> {
    const atLocation = filter.locationId ? Prisma.sql`AND sl."locationId" = ${filter.locationId}` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<(Omit<LowStockLine, 'alertPending'> & { alertPending: RawBoolean })[]>`
      SELECT sl."variantId", v."sku", p."id" AS "productId", p."name" AS "productName",
             sl."locationId", l."name" AS "locationName", sl."onHand", sl."reserved",
             ${integerResult(Prisma.sql`sl."onHand" - sl."reserved"`)} AS "available",
             ${integerResult(Prisma.sql`COALESCE(v."lowStockThreshold", ${DEFAULT_LOW_STOCK_THRESHOLD})`)} AS "threshold",
             EXISTS (SELECT 1 FROM "LowStockAlert" a
                      WHERE a."variantId" = sl."variantId" AND a."locationId" = sl."locationId"
                        AND a."status" = 'PENDING') AS "alertPending"
      FROM "StockLevel" sl
      JOIN "StockLocation" l ON l."id" = sl."locationId" AND l."isActive"
      JOIN "Variant" v ON v."id" = sl."variantId" AND v."isActive"
      JOIN "Product" p ON p."id" = v."productId" AND p."status" <> 'ARCHIVED'
      WHERE (sl."onHand" - sl."reserved") <= COALESCE(v."lowStockThreshold", ${DEFAULT_LOW_STOCK_THRESHOLD})
        ${atLocation}
      ORDER BY "available", v."sku", l."name", sl."locationId"
      LIMIT ${filter.first}`;
    return rows.map((row) => ({ ...row, alertPending: Boolean(row.alertPending) }));
  }

  /** What a digest lists, for its email. */
  async digestItems(digestId: string): Promise<DigestItem[]> {
    const rows = await this.prisma.lowStockAlert.findMany({
      where: { digestId, status: LowStockAlertStatus.SENT },
      select: {
        availableAtDigest: true,
        location: { select: { name: true } },
        variant: { select: { sku: true, lowStockThreshold: true, product: { select: { name: true } } } },
      },
    });
    return rows.map((row) => {
      // A CHECK constraint sets availableAtDigest on every SENT alert.
      if (row.availableAtDigest === null) throw new Error(`Alert of digest "${digestId}" has no availableAtDigest`);
      return {
        locationName: row.location.name,
        productName: row.variant.product.name,
        sku: row.variant.sku,
        available: row.availableAtDigest,
        threshold: row.variant.lowStockThreshold,
      };
    });
  }
}
