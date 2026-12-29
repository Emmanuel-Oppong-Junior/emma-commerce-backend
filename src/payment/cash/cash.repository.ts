import { Injectable } from '@nestjs/common';
import { CashCollection, CashRefundPayout, CashRemittance, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RiderCashRow } from './cash-report';
import { RemittingRiderFacts } from './cash-remittance';

type Tx = Prisma.TransactionClient;

export type CollectionRecord = CashCollection & { orderNumber: number };
export type PayoutRecord = CashRefundPayout & { orderId: string; orderNumber: number };
export type RemittanceRecord = CashRemittance & { collections: CollectionRecord[]; refundPayouts: PayoutRecord[] };

export interface LockedPayout {
  id: string;
  paidOutById: string;
  remittanceId: string | null;
  amount: Prisma.Decimal;
}

export interface LockedCollection {
  id: string;
  riderId: string | null;
  remittanceId: string | null;
  amount: Prisma.Decimal;
}

export interface NewRemittance {
  riderId: string;
  receivedById: string;
  amount: Prisma.Decimal;
  expectedAmount: Prisma.Decimal;
  discrepancy: Prisma.Decimal;
  currency: string;
  note: string | null;
  receivedAt: Date;
}

export interface UncollectedDeliveryRow {
  orderId: string;
  orderNumber: number;
  grandTotal: Prisma.Decimal;
  deliveredAt: Date;
}

const WITH_ORDER_NUMBER = { order: { select: { orderNumber: true } } } as const;
const UNCOLLECTED_DELIVERIES_LISTED = 100;
const WITH_PAYOUT_ORDER = {
  refund: {
    select: { attempt: { select: { intent: { select: { order: { select: { id: true, orderNumber: true } } } } } } },
  },
} as const;
const REMITTANCE_INCLUDE = {
  collections: { include: WITH_ORDER_NUMBER, orderBy: { collectedAt: 'asc' } },
  refundPayouts: { include: WITH_PAYOUT_ORDER, orderBy: [{ paidOutAt: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.CashRemittanceInclude;

type PayoutWithOrder = CashRefundPayout & {
  refund: { attempt: { intent: { order: { id: string; orderNumber: number } } } };
};

function toPayoutRecord({ refund, ...payout }: PayoutWithOrder): PayoutRecord {
  const { order } = refund.attempt.intent;
  return { ...payout, orderId: order.id, orderNumber: order.orderNumber };
}

function toRemittanceRecord(
  remittance: CashRemittance & {
    collections: (CashCollection & { order: { orderNumber: number } })[];
    refundPayouts: PayoutWithOrder[];
  },
): RemittanceRecord {
  return {
    ...remittance,
    collections: remittance.collections.map(toCollectionRecord),
    refundPayouts: remittance.refundPayouts.map(toPayoutRecord),
  };
}

function toCollectionRecord({
  order,
  ...collection
}: CashCollection & { order: { orderNumber: number } }): CollectionRecord {
  return { ...collection, orderNumber: order.orderNumber };
}

// A count is a bigint on PostgreSQL and MySQL alike (no portable integer cast); a sum a decimal.
type SqlCount = bigint | number;
type SqlAmount = Prisma.Decimal | string | number;

// eslint-disable-next-line no-restricted-syntax -- a row count, not money
const countOf = (count: SqlCount): number => Number(count);

/** RiderCashRow as the report query returns it. */
interface SqlRiderCashRow {
  riderId: string;
  riderName: string | null;
  collectionsCount: SqlCount;
  collectedTotal: SqlAmount;
  outstandingCount: SqlCount;
  outstandingTotal: SqlAmount;
  paidOutCount: SqlCount;
  paidOutTotal: SqlAmount;
  remittancesCount: SqlCount;
  remittedTotal: SqlAmount;
  discrepancyCount: SqlCount;
  shortTotal: SqlAmount;
  overTotal: SqlAmount;
}

function toRiderCashRow(row: SqlRiderCashRow): RiderCashRow {
  return {
    riderId: row.riderId,
    riderName: row.riderName,
    collectionsCount: countOf(row.collectionsCount),
    collectedTotal: new Prisma.Decimal(row.collectedTotal),
    outstandingCount: countOf(row.outstandingCount),
    outstandingTotal: new Prisma.Decimal(row.outstandingTotal),
    paidOutCount: countOf(row.paidOutCount),
    paidOutTotal: new Prisma.Decimal(row.paidOutTotal),
    remittancesCount: countOf(row.remittancesCount),
    remittedTotal: new Prisma.Decimal(row.remittedTotal),
    discrepancyCount: countOf(row.discrepancyCount),
    shortTotal: new Prisma.Decimal(row.shortTotal),
    overTotal: new Prisma.Decimal(row.overTotal),
  };
}

// A delivered cash-on-delivery shipment whose order has no cash collection. Shipments migrated without a delivery
// time fall back to their last update.
function uncollectedDeliveries(from: Date, to: Date): Prisma.Sql {
  return Prisma.sql`
    SELECT o.id AS "orderId", o."orderNumber", o."grandTotal", COALESCE(s."deliveredAt", s."updatedAt") AS "deliveredAt"
    FROM "Shipment" s
    JOIN "Order" o ON o.id = s."orderId"
    WHERE o."paymentMethod" = 'CASH_ON_DELIVERY'
      AND s.status = 'DELIVERED'
      AND COALESCE(s."deliveredAt", s."updatedAt") >= ${from}
      AND COALESCE(s."deliveredAt", s."updatedAt") < ${to}
      AND NOT EXISTS (SELECT 1 FROM "CashCollection" cc WHERE cc."orderId" = o.id)`;
}

@Injectable()
export class CashRepository {
  constructor(private readonly prisma: PrismaService) {}

  runTransaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }

  async findRemittingRider(tx: Tx, riderId: string): Promise<RemittingRiderFacts | null> {
    const rider = await tx.user.findUnique({
      where: { id: riderId },
      select: { isActive: true, storeMemberships: { select: { id: true }, take: 1 } },
    });
    if (!rider) return null;
    const collection = await tx.cashCollection.findFirst({ where: { riderId }, select: { id: true } });
    return {
      isActive: rider.isActive,
      isStaff: rider.storeMemberships.length > 0,
      hasCollections: collection !== null,
    };
  }

  /** Row-locks the collections (in id order, so concurrent remittances cannot deadlock) and reads them. */
  lockCollections(tx: Tx, ids: string[]): Promise<LockedCollection[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return tx.$queryRaw<LockedCollection[]>`
      SELECT id, "riderId", "remittanceId", amount FROM "CashCollection"
      WHERE id IN (${Prisma.join(ids)})
      ORDER BY id
      FOR UPDATE`;
  }

  /** Row-locks the refund payouts (in id order, after the collections) and reads them. */
  lockPayouts(tx: Tx, ids: string[]): Promise<LockedPayout[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return tx.$queryRaw<LockedPayout[]>`
      SELECT id, "paidOutById", "remittanceId", amount FROM "CashRefundPayout"
      WHERE id IN (${Prisma.join(ids)})
      ORDER BY id
      FOR UPDATE`;
  }

  /** Links the payouts to the remittance only while they are still this person's and not netted elsewhere. */
  async linkPayouts(tx: Tx, remittanceId: string, riderId: string, ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const { count } = await tx.cashRefundPayout.updateMany({
      where: { id: { in: ids }, paidOutById: riderId, remittanceId: null },
      data: { remittanceId },
    });
    return count;
  }

  createRemittance(tx: Tx, data: NewRemittance): Promise<CashRemittance> {
    return tx.cashRemittance.create({ data });
  }

  /** Links the collections to the remittance only while they are still this rider's and unremitted. */
  async linkCollections(tx: Tx, remittanceId: string, riderId: string, ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const { count } = await tx.cashCollection.updateMany({
      where: { id: { in: ids }, riderId, remittanceId: null },
      data: { remittanceId },
    });
    return count;
  }

  async findRemittance(tx: Tx, id: string): Promise<RemittanceRecord> {
    return toRemittanceRecord(
      await tx.cashRemittance.findUniqueOrThrow({ where: { id }, include: REMITTANCE_INCLUDE }),
    );
  }

  async findRemittances(riderId: string | undefined, take: number): Promise<RemittanceRecord[]> {
    const remittances = await this.prisma.cashRemittance.findMany({
      where: { ...(riderId && { riderId }) },
      include: REMITTANCE_INCLUDE,
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take,
    });
    return remittances.map(toRemittanceRecord);
  }

  async findUnremittedCollections(riderId: string): Promise<CollectionRecord[]> {
    const collections = await this.prisma.cashCollection.findMany({
      where: { riderId, remittanceId: null },
      include: WITH_ORDER_NUMBER,
      orderBy: [{ collectedAt: 'asc' }, { id: 'asc' }],
    });
    return collections.map(toCollectionRecord);
  }

  async findUnremittedPayouts(riderId: string): Promise<PayoutRecord[]> {
    const payouts = await this.prisma.cashRefundPayout.findMany({
      where: { paidOutById: riderId, remittanceId: null },
      include: WITH_PAYOUT_ORDER,
      orderBy: [{ paidOutAt: 'asc' }, { id: 'asc' }],
    });
    return payouts.map(toPayoutRecord);
  }

  /**
   * Per rider: collections taken in [from, to) (and how many are still unremitted), cash refunds paid out in it (the
   * unremitted ones come off the outstanding total), remittances received in it.
   */
  async findRiderCashRows(from: Date, to: Date, riderId?: string): Promise<RiderCashRow[]> {
    const collectionRider = riderId ? Prisma.sql`AND cc."riderId" = ${riderId}` : Prisma.empty;
    const remittanceRider = riderId ? Prisma.sql`AND r."riderId" = ${riderId}` : Prisma.empty;
    const payoutRider = riderId ? Prisma.sql`AND p."paidOutById" = ${riderId}` : Prisma.empty;
    // Every rider with any of the three, then each kind joined to them (MySQL has no FULL OUTER JOIN).
    const rows = await this.prisma.$queryRaw<SqlRiderCashRow[]>`
      WITH collected AS (
        SELECT cc."riderId",
          count(*) AS "collectionsCount",
          sum(cc.amount) AS "collectedTotal",
          count(CASE WHEN cc."remittanceId" IS NULL THEN 1 END) AS "outstandingCount",
          COALESCE(sum(CASE WHEN cc."remittanceId" IS NULL THEN cc.amount END), 0) AS "outstandingTotal"
        FROM "CashCollection" cc
        WHERE cc."riderId" IS NOT NULL AND cc."collectedAt" >= ${from} AND cc."collectedAt" < ${to} ${collectionRider}
        GROUP BY cc."riderId"
      ),
      paid_out AS (
        SELECT p."paidOutById" AS "riderId",
          count(*) AS "paidOutCount",
          sum(p.amount) AS "paidOutTotal",
          COALESCE(sum(CASE WHEN p."remittanceId" IS NULL THEN p.amount END), 0) AS "outstandingPaidOut"
        FROM "CashRefundPayout" p
        WHERE p."paidOutAt" >= ${from} AND p."paidOutAt" < ${to} ${payoutRider}
        GROUP BY p."paidOutById"
      ),
      remitted AS (
        SELECT r."riderId",
          count(*) AS "remittancesCount",
          sum(r.amount) AS "remittedTotal",
          count(CASE WHEN r.discrepancy <> 0 THEN 1 END) AS "discrepancyCount",
          COALESCE(sum(CASE WHEN r.discrepancy < 0 THEN -r.discrepancy END), 0) AS "shortTotal",
          COALESCE(sum(CASE WHEN r.discrepancy > 0 THEN r.discrepancy END), 0) AS "overTotal"
        FROM "CashRemittance" r
        WHERE r."receivedAt" >= ${from} AND r."receivedAt" < ${to} ${remittanceRider}
        GROUP BY r."riderId"
      ),
      riders AS (
        SELECT "riderId" FROM collected UNION SELECT "riderId" FROM remitted UNION SELECT "riderId" FROM paid_out
      )
      SELECT u.id AS "riderId", u.name AS "riderName",
        COALESCE(c."collectionsCount", 0) AS "collectionsCount",
        COALESCE(c."collectedTotal", 0) AS "collectedTotal",
        COALESCE(c."outstandingCount", 0) AS "outstandingCount",
        COALESCE(c."outstandingTotal", 0) - COALESCE(p."outstandingPaidOut", 0) AS "outstandingTotal",
        COALESCE(p."paidOutCount", 0) AS "paidOutCount",
        COALESCE(p."paidOutTotal", 0) AS "paidOutTotal",
        COALESCE(m."remittancesCount", 0) AS "remittancesCount",
        COALESCE(m."remittedTotal", 0) AS "remittedTotal",
        COALESCE(m."discrepancyCount", 0) AS "discrepancyCount",
        COALESCE(m."shortTotal", 0) AS "shortTotal",
        COALESCE(m."overTotal", 0) AS "overTotal"
      FROM riders x
      JOIN "User" u ON u.id = x."riderId"
      LEFT JOIN collected c ON c."riderId" = x."riderId"
      LEFT JOIN remitted m ON m."riderId" = x."riderId"
      LEFT JOIN paid_out p ON p."riderId" = x."riderId"`;
    return rows.map(toRiderCashRow);
  }

  async findUncollectedDeliveries(
    from: Date,
    to: Date,
  ): Promise<{ count: number; total: Prisma.Decimal; orders: UncollectedDeliveryRow[] }> {
    const [summary] = await this.prisma.$queryRaw<{ count: SqlCount; total: SqlAmount }[]>`
      SELECT count(*) AS count, COALESCE(sum("grandTotal"), 0) AS total FROM (${uncollectedDeliveries(from, to)}) d`;
    const orders = await this.prisma.$queryRaw<UncollectedDeliveryRow[]>`
      SELECT * FROM (${uncollectedDeliveries(from, to)}) d
      ORDER BY "deliveredAt", "orderId"
      LIMIT ${UNCOLLECTED_DELIVERIES_LISTED}`;
    return { count: countOf(summary.count), total: new Prisma.Decimal(summary.total), orders };
  }
}
