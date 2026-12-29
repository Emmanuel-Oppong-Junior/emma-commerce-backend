import { Injectable } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { AnalyticsDailySales, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../commons/audit.service';
import { badRequest } from '../commons/refusals';
import { roundHalfUp } from '../commons/money/money';
import { JobQueue } from '../jobs/job-queues';
import { BackgroundJobs } from '../jobs/background-jobs';
import { DEFAULT_LOW_STOCK_THRESHOLD } from '../inventory/stock';
import { rawBoolean, rawInteger } from '../prisma/dialects/raw-values';
import { DashboardSummary } from './entities/dashboard-summary.entity';
import {
  AnalyticsRebuild,
  CategoryMargin,
  Cohort,
  ConversionReport,
  InventoryValuation,
  MarginReport,
  ProductMargin,
  PromotionPerformance,
  SalesReport,
  TopCategory,
  TopProduct,
} from './entities/reports.entities';
import { TopProductsOrder } from './dto/report.args';
import {
  addDays,
  DayRange,
  dayKey,
  daysIn,
  daysOf,
  groupByBucket,
  ReportBucket,
  RangeRefusal,
  reportRange,
  startOfUtcDay,
} from './domain/report-range';
import { DailySales, salesTotals } from './domain/sales-totals';
import { margin, MarginSums } from './domain/margins';
import { funnel } from './domain/conversion';
import {
  addMonths,
  assembleCohorts,
  CohortCell,
  CohortSize,
  MAX_COHORTS,
  monthsBetween,
  parseMonth,
} from './domain/cohorts';
import { ANALYTICS_REBUILD_JOB, RebuildJobData } from './rollup/analytics-rollup.service';
import { sqlDay } from './rollup/analytics-rollup.repository';

// A variant's available stock over all locations; 0 when it has no stock level yet.
const AVAILABLE_STOCK = Prisma.sql`COALESCE((SELECT sum(sl."onHand" - sl."reserved") FROM "StockLevel" sl WHERE sl."variantId" = v.id), 0)`;

const MARGIN_SUMS = Prisma.sql`
  COALESCE(sum(a."unitsSold"), 0) AS "unitsSold",
  COALESCE(sum(a."costedNetSales"), 0) AS "costedNetSales",
  COALESCE(sum(a.cogs), 0) AS cogs,
  COALESCE(sum(a."unknownCostUnits"), 0) AS "unknownCostUnits",
  COALESCE(sum(a."unknownCostNetSales"), 0) AS "unknownCostNetSales"
`;
const BY_MARGIN = Prisma.sql`sum(a."costedNetSales") - sum(a.cogs) DESC`;
// Rows without a category last, where an ascending sort puts NULL on PostgreSQL (MySQL puts it first).
const BY_CATEGORY = Prisma.sql`p."categoryId" IS NULL, p."categoryId"`;

/** The rollup days of the range: a.day in [from, to). */
const inRange = ({ from, to }: DayRange) => Prisma.sql`a.day >= ${sqlDay(from)} AND a.day < ${sqlDay(to)}`;

// Months as a number (year x 12 + month - 1), which every database can group and subtract.
const monthIndex = (day: Prisma.Sql) => Prisma.sql`(EXTRACT(YEAR FROM ${day}) * 12 + EXTRACT(MONTH FROM ${day}) - 1)`;
const monthOfIndex = (index: number) => new Date(Date.UTC(Math.floor(index / 12), index % 12, 1));

type RawMarginSums = Omit<MarginSums, 'unitsSold' | 'unknownCostUnits'> & {
  unitsSold: unknown;
  unknownCostUnits: unknown;
};
const marginSums = ({ unitsSold, unknownCostUnits, ...amounts }: RawMarginSums): MarginSums => ({
  ...amounts,
  unitsSold: rawInteger(unitsSold, 'unitsSold'),
  unknownCostUnits: rawInteger(unknownCostUnits, 'unknownCostUnits'),
});

const ZERO = new Decimal(0);

function zeroDay(day: Date): DailySales {
  return {
    day,
    paidOrders: 0,
    unitsSold: 0,
    grossRevenue: ZERO,
    itemSales: ZERO,
    itemDiscounts: ZERO,
    orderDiscounts: ZERO,
    loyaltyDiscounts: ZERO,
    shipping: ZERO,
    shippingDiscounts: ZERO,
    tax: ZERO,
    refundCount: 0,
    refunds: ZERO,
    refundedShipping: ZERO,
    refundedTax: ZERO,
    unallocatedRefunds: ZERO,
    ordersPlaced: 0,
    cartsStarted: 0,
    checkoutQuotes: 0,
  };
}

/**
 * Staff reports (P8-A). Sales, margins, top sellers, conversion, cohorts and promotions read the daily rollups the
 * analytics jobs build (bounded by the 731-day range); inventory valuation and the dashboard's stock counts are live.
 */
@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly jobs: BackgroundJobs,
  ) {}

  async salesReport(firstDay: string, lastDay: string, bucket: ReportBucket): Promise<SalesReport> {
    const { days, computed } = await this.dailySales(toRange(firstDay, lastDay));
    return {
      totals: salesTotals(days),
      buckets: groupByBucket(days, bucket).map((group) => ({
        firstDay: dayKey(group.firstDay),
        lastDay: dayKey(group.lastDay),
        ...salesTotals(group.rows),
      })),
      ...freshness(computed, days.length),
    };
  }

  async conversionReport(firstDay: string, lastDay: string, bucket: ReportBucket): Promise<ConversionReport> {
    const { days, computed } = await this.dailySales(toRange(firstDay, lastDay));
    return {
      totals: funnel(days),
      buckets: groupByBucket(days, bucket).map((group) => ({
        firstDay: dayKey(group.firstDay),
        lastDay: dayKey(group.lastDay),
        ...funnel(group.rows),
      })),
      ...freshness(computed, days.length),
    };
  }

  async topProducts(
    firstDay: string,
    lastDay: string,
    first: number,
    orderBy: TopProductsOrder,
  ): Promise<TopProduct[]> {
    const range = toRange(firstDay, lastDay);
    const order =
      orderBy === TopProductsOrder.SALES
        ? Prisma.sql`sum(a.sales) DESC, sum(a."unitsSold") DESC`
        : Prisma.sql`sum(a."unitsSold") DESC, sum(a.sales) DESC`;
    const rows = await this.prisma.$queryRaw<
      (Omit<TopProduct, 'archived' | 'netSales' | 'unitsSold' | 'unitsRefunded'> & {
        status: string;
        unitsSold: unknown;
        unitsRefunded: unknown;
      })[]
    >`
      SELECT a."productId", p.name AS "productName", p.status AS status,
        sum(a."unitsSold") AS "unitsSold", sum(a."unitsRefunded") AS "unitsRefunded",
        sum(a.sales) AS sales, sum(a.refunds) AS refunds
      FROM "AnalyticsDailyVariant" a JOIN "Product" p ON p.id = a."productId"
      WHERE ${inRange(range)}
      GROUP BY a."productId", p.name, p.status
      HAVING sum(a."unitsSold") > 0
      ORDER BY ${order}, a."productId"
      LIMIT ${first}
    `;
    return rows.map(({ status, unitsSold, unitsRefunded, ...row }) => ({
      ...row,
      unitsSold: rawInteger(unitsSold, 'unitsSold'),
      unitsRefunded: rawInteger(unitsRefunded, 'unitsRefunded'),
      archived: status === 'ARCHIVED',
      netSales: row.sales.sub(row.refunds),
    }));
  }

  async topCategories(firstDay: string, lastDay: string, first: number): Promise<TopCategory[]> {
    const range = toRange(firstDay, lastDay);
    const rows = await this.prisma.$queryRaw<(Omit<TopCategory, 'netSales' | 'unitsSold'> & { unitsSold: unknown })[]>`
      SELECT p."categoryId", c.name AS "categoryName", sum(a."unitsSold") AS "unitsSold",
        sum(a.sales) AS sales, sum(a.refunds) AS refunds
      FROM "AnalyticsDailyVariant" a
      JOIN "Product" p ON p.id = a."productId"
      LEFT JOIN "Category" c ON c.id = p."categoryId"
      WHERE ${inRange(range)}
      GROUP BY p."categoryId", c.name
      HAVING sum(a."unitsSold") > 0
      ORDER BY sum(a.sales) DESC, ${BY_CATEGORY}
      LIMIT ${first}
    `;
    return rows.map(({ unitsSold, ...row }) => ({
      ...row,
      unitsSold: rawInteger(unitsSold, 'unitsSold'),
      netSales: row.sales.sub(row.refunds),
    }));
  }

  async marginReport(firstDay: string, lastDay: string, first: number): Promise<MarginReport> {
    const range = toRange(firstDay, lastDay);
    const [[overall], products, categories, [unallocated]] = await Promise.all([
      this.prisma.$queryRaw<RawMarginSums[]>`
        SELECT ${MARGIN_SUMS} FROM "AnalyticsDailyVariant" a WHERE ${inRange(range)}
      `,
      this.prisma.$queryRaw<(RawMarginSums & { productId: string; productName: string; status: string })[]>`
        SELECT a."productId", p.name AS "productName", p.status AS status, ${MARGIN_SUMS}
        FROM "AnalyticsDailyVariant" a JOIN "Product" p ON p.id = a."productId"
        WHERE ${inRange(range)}
        GROUP BY a."productId", p.name, p.status
        ORDER BY ${BY_MARGIN}, a."productId"
        LIMIT ${first}
      `,
      this.prisma.$queryRaw<(RawMarginSums & { categoryId: string | null; categoryName: string | null })[]>`
        SELECT p."categoryId", c.name AS "categoryName", ${MARGIN_SUMS}
        FROM "AnalyticsDailyVariant" a
        JOIN "Product" p ON p.id = a."productId"
        LEFT JOIN "Category" c ON c.id = p."categoryId"
        WHERE ${inRange(range)}
        GROUP BY p."categoryId", c.name
        ORDER BY ${BY_MARGIN}, ${BY_CATEGORY}
        LIMIT ${first}
      `,
      this.prisma.$queryRaw<{ amount: Decimal }[]>`
        SELECT COALESCE(sum(a."unallocatedRefunds"), 0) AS amount
        FROM "AnalyticsDailySales" a WHERE ${inRange(range)}
      `,
    ]);
    return {
      overall: margin(marginSums(overall)),
      byProduct: products.map(({ productId, productName, status, ...sums }): ProductMargin => ({
        productId,
        productName,
        archived: status === 'ARCHIVED',
        ...margin(marginSums(sums)),
      })),
      byCategory: categories.map(({ categoryId, categoryName, ...sums }): CategoryMargin => ({
        categoryId,
        categoryName,
        ...margin(marginSums(sums)),
      })),
      unallocatedRefunds: unallocated.amount,
    };
  }

  async cohortReport(firstMonthText: string, lastMonthText: string, followMonths: number, now = new Date()) {
    const firstMonth = parseMonth(firstMonthText);
    const lastMonth = parseMonth(lastMonthText);
    if (!firstMonth || !lastMonth) throw badRequest('INVALID_MONTH', 'Months are YYYY-MM');
    if (lastMonth < firstMonth) {
      throw badRequest(
        RangeRefusal.INVALID_DATE_RANGE,
        `The last month ${lastMonthText} is before the first month ${firstMonthText}`,
      );
    }
    if (monthsBetween(firstMonth, lastMonth) >= MAX_COHORTS) {
      throw badRequest(RangeRefusal.DATE_RANGE_TOO_LONG, `A cohort report covers at most ${MAX_COHORTS} months`);
    }
    const from = firstMonth;
    const to = addMonths(lastMonth, 1);
    const [sizeRows, cellRows] = await Promise.all([
      this.prisma.$queryRaw<{ cohort: unknown; customers: unknown; repeatCustomers: unknown }[]>`
        WITH firsts AS (${firstPaidMonths(from, to)})
        SELECT f.cohort, count(*) AS customers,
          sum(CASE WHEN f."totalOrders" >= 2 THEN 1 ELSE 0 END) AS "repeatCustomers"
        FROM firsts f
        GROUP BY f.cohort
      `,
      this.prisma.$queryRaw<
        { cohort: unknown; offset: unknown; activeCustomers: unknown; orders: unknown; netRevenue: Decimal }[]
      >`
        WITH firsts AS (${firstPaidMonths(from, to)}),
        months AS (
          SELECT f.cohort, c."customerKey", ${monthIndex(Prisma.sql`c.day`)} AS "month",
            sum(c.orders) AS orders, sum(c.revenue - c.refunds) AS "netRevenue"
          FROM firsts f JOIN "AnalyticsDailyCustomer" c ON c."customerKey" = f."customerKey"
          GROUP BY 1, 2, 3
        )
        SELECT cohort, "month" - cohort AS "offset", sum(CASE WHEN orders > 0 THEN 1 ELSE 0 END) AS "activeCustomers",
          sum(orders) AS orders, sum("netRevenue") AS "netRevenue"
        FROM months
        WHERE "month" - cohort <= ${followMonths}
        GROUP BY 1, 2
      `,
    ]);
    const sizes = sizeRows.map((row): CohortSize => ({
      month: monthOfIndex(rawInteger(row.cohort, 'cohort')),
      customers: rawInteger(row.customers, 'customers'),
      repeatCustomers: rawInteger(row.repeatCustomers, 'repeatCustomers'),
    }));
    const cells = cellRows.map((row): CohortCell => ({
      month: monthOfIndex(rawInteger(row.cohort, 'cohort')),
      offset: rawInteger(row.offset, 'offset'),
      activeCustomers: rawInteger(row.activeCustomers, 'activeCustomers'),
      orders: rawInteger(row.orders, 'orders'),
      netRevenue: row.netRevenue,
    }));
    const cohorts = assembleCohorts(sizes, cells, {
      firstMonth,
      lastMonth,
      followMonths,
      currentMonth: parseMonth(dayKey(now).slice(0, 7))!,
    });
    return cohorts.map((cohort): Cohort => ({ ...cohort, month: dayKey(cohort.month).slice(0, 7) }));
  }

  async inventoryValuation(): Promise<InventoryValuation> {
    const [locationRows, [{ unknownCostVariants }]] = await Promise.all([
      this.prisma.$queryRaw<
        {
          locationId: string;
          locationName: string;
          isActive: unknown;
          units: unknown;
          value: Decimal;
          unknownCostUnits: unknown;
        }[]
      >`
        SELECT l.id AS "locationId", l.name AS "locationName", l."isActive",
          COALESCE(sum(sl."onHand"), 0) AS units,
          COALESCE(sum(CASE WHEN v."costPrice" IS NOT NULL THEN sl."onHand" * v."costPrice" END), 0) AS value,
          COALESCE(sum(CASE WHEN v."costPrice" IS NULL THEN sl."onHand" END), 0) AS "unknownCostUnits"
        FROM "StockLocation" l
        LEFT JOIN "StockLevel" sl ON sl."locationId" = l.id AND sl."onHand" > 0
        LEFT JOIN "Variant" v ON v.id = sl."variantId"
        GROUP BY l.id, l.name, l."isActive", l."isDefault"
        ORDER BY l."isDefault" DESC, l.name, l.id
      `,
      this.prisma.$queryRaw<{ unknownCostVariants: unknown }[]>`
        SELECT count(DISTINCT sl."variantId") AS "unknownCostVariants"
        FROM "StockLevel" sl JOIN "Variant" v ON v.id = sl."variantId"
        WHERE sl."onHand" > 0 AND v."costPrice" IS NULL
      `,
    ]);
    const locations = locationRows.map((location) => ({
      ...location,
      isActive: rawBoolean(location.isActive, 'isActive'),
      units: rawInteger(location.units, 'units'),
      unknownCostUnits: rawInteger(location.unknownCostUnits, 'unknownCostUnits'),
    }));
    return {
      units: locations.reduce((sum, location) => sum + location.units, 0),
      value: roundHalfUp(locations.reduce((sum, location) => sum.add(location.value), ZERO)),
      unknownCostUnits: locations.reduce((sum, location) => sum + location.unknownCostUnits, 0),
      unknownCostVariants: rawInteger(unknownCostVariants, 'unknownCostVariants'),
      locations: locations.map((location) => ({ ...location, value: roundHalfUp(location.value) })),
    };
  }

  async promotionPerformance(firstDay: string, lastDay: string, first: number): Promise<PromotionPerformance[]> {
    const range = toRange(firstDay, lastDay);
    const rows = await this.prisma.$queryRaw<
      (Omit<PromotionPerformance, 'orders' | 'units'> & { orders: unknown; units: unknown })[]
    >`
      SELECT a."promotionId", p.name AS "promotionName", NULLIF(a."couponCode", '') AS "couponCode",
        sum(a.orders) AS orders, sum(a.discount) AS discount, sum(a.revenue) AS revenue, sum(a.units) AS units
      FROM "AnalyticsDailyPromotion" a LEFT JOIN "Promotion" p ON p.id = a."promotionId"
      WHERE ${inRange(range)}
      GROUP BY a."promotionId", p.name, a."couponCode"
      ORDER BY sum(a.discount) DESC, a."promotionId", a."couponCode"
      LIMIT ${first}
    `;
    return rows.map(({ orders, units, ...row }) => ({
      ...row,
      orders: rawInteger(orders, 'orders'),
      units: rawInteger(units, 'units'),
    }));
  }

  /** Today's sales from the rollup (refreshed every 15 minutes) and the live low-stock counts. */
  async dashboardSummary(now = new Date()): Promise<DashboardSummary> {
    const today = startOfUtcDay(now);
    const [totalUsers, todayRow, lowStockProducts, lowStockVariants] = await Promise.all([
      this.prisma.user.count({ where: { isActive: true } }),
      this.prisma.analyticsDailySales.findUnique({ where: { day: today } }),
      this.prisma.$queryRaw<[{ count: unknown }]>`
        SELECT COUNT(DISTINCT p.id) AS count
        FROM "Product" p JOIN "Variant" v ON v."productId" = p.id
        WHERE p."status" <> 'ARCHIVED' AND v."isActive"
          AND ${AVAILABLE_STOCK} <= COALESCE(v."lowStockThreshold", ${DEFAULT_LOW_STOCK_THRESHOLD})
      `.then((rows) => rawInteger(rows[0].count, 'lowStockProductCount')),
      this.prisma.$queryRaw<[{ count: unknown }]>`
        SELECT COUNT(*) AS count
        FROM "Variant" v JOIN "Product" p ON p.id = v."productId"
        WHERE p."status" <> 'ARCHIVED' AND v."isActive"
          AND ${AVAILABLE_STOCK} <= COALESCE(v."lowStockThreshold", ${DEFAULT_LOW_STOCK_THRESHOLD})
      `.then((rows) => rawInteger(rows[0].count, 'lowStockVariantCount')),
    ]);
    const sales = salesTotals([todayRow ?? zeroDay(today)]);
    return {
      totalUsers,
      ordersToday: sales.paidOrders,
      revenueToday: sales.netRevenue,
      grossRevenueToday: sales.grossRevenue,
      refundsToday: sales.refunds,
      lowStockProductCount: lowStockProducts,
      lowStockVariantCount: lowStockVariants,
    };
  }

  /**
   * Queues a rebuild of the days on the maintenance queue (the worker runs it) and audits who asked. Days after today
   * (UTC) are refused with FUTURE_DAY: they have nothing to roll up (UAT-126).
   */
  async requestRebuild(
    firstDay: string,
    lastDay: string,
    actorId: string,
    now = new Date(),
  ): Promise<AnalyticsRebuild> {
    const range = toRange(firstDay, lastDay);
    if (range.to > addDays(startOfUtcDay(now), 1)) {
      throw badRequest(
        RangeRefusal.FUTURE_DAY,
        `The last day ${lastDay} is after today (${dayKey(now)} UTC): only days up to today can be rebuilt`,
      );
    }
    const data: RebuildJobData = { from: dayKey(range.from), to: dayKey(range.to) };
    const jobId = await this.jobs.add(JobQueue.MAINTENANCE, ANALYTICS_REBUILD_JOB, data);
    await this.auditService.log({
      entity: 'AnalyticsRollup',
      entityId: jobId,
      action: 'CREATE',
      userId: actorId,
      details: { firstDay, lastDay, days: daysIn(range) },
    });
    return { jobId, firstDay, lastDay };
  }

  /** Every day of the range, a day not computed yet as zeros, and how many were computed. */
  private async dailySales(range: DayRange): Promise<{ days: DailySales[]; computed: AnalyticsDailySales[] }> {
    const computed = await this.prisma.analyticsDailySales.findMany({
      where: { day: { gte: range.from, lt: range.to } },
      orderBy: { day: 'asc' },
    });
    const byDay = new Map(computed.map((row) => [row.day.getTime(), row]));
    return { days: daysOf(range).map((day) => byDay.get(day.getTime()) ?? zeroDay(day)), computed };
  }
}

function toRange(firstDay: string, lastDay: string): DayRange {
  const result = reportRange(firstDay, lastDay);
  if ('problem' in result) throw badRequest(result.reason, result.problem);
  return result.range;
}

function freshness(
  computed: AnalyticsDailySales[],
  days: number,
): { refreshedAt: Date | null; daysNotComputed: number } {
  const refreshedAt = computed.reduce<Date | null>(
    (oldest, row) => (oldest === null || row.computedAt < oldest ? row.computedAt : oldest),
    null,
  );
  return { refreshedAt, daysNotComputed: days - computed.length };
}

/** Customers whose first paid order fell in [from, to), with that month (as an index) and their paid orders since. */
function firstPaidMonths(from: Date, to: Date): Prisma.Sql {
  const firstPaidDay = Prisma.sql`MIN(CASE WHEN c.orders > 0 THEN c.day END)`;
  return Prisma.sql`
    SELECT c."customerKey", ${monthIndex(firstPaidDay)} AS cohort, sum(c.orders) AS "totalOrders"
    FROM "AnalyticsDailyCustomer" c
    GROUP BY c."customerKey"
    HAVING ${firstPaidDay} >= ${sqlDay(from)} AND ${firstPaidDay} < ${sqlDay(to)}
  `;
}
