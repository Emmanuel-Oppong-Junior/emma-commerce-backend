import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { decimalQuotient } from '../../prisma/dialects/decimal-quotient';
import { rawInteger } from '../../prisma/dialects/raw-values';
import { sha256Hex } from '../../prisma/dialects/sha256-hex';
import { DayRange, dayKey, daysOf } from '../domain/report-range';

type Tx = Prisma.TransactionClient;

/** A UTC day as a DATE (stored timestamps are UTC: a timestamp compares with it as that day's midnight). */
export const sqlDay = (day: Date) => Prisma.sql`CAST(${dayKey(day)} AS DATE)`;

/**
 * A payment accepted for its order: a settled online attempt, or a recorded cash collection (which also writes a
 * CAPTURED cash-on-delivery attempt). Captured payments held for review are queued for refund, never revenue.
 */
const ACCEPTED = Prisma.sql`pa.status = 'CAPTURED' AND pa."reviewReason" IS NULL AND pa.deleted = false`;

// An attempt has no settled-at column: updatedAt is written by the settling update and only touched again by an
// admin soft delete or restore. Cash is recognised when it was collected.
const RECOGNISED_AT = Prisma.sql`COALESCE(cc."collectedAt", pa."updatedAt")`;

// Tax-exclusive net of a line: what it was charged (its share of the cart adjustments included) minus its tax. The
// pricing engine taxes the line before cart promotions, so its stored tax stands. The line's tax is the sum of its tax
// lines (none: unitTax x quantity): since PRICING_VERSION 7 it is split on the line and unitTax x quantity can be a
// pesewa off it.
const LINE_CHARGED = Prisma.sql`(oi."lineTotal" + oi."orderAdjustmentShare")`;
const LINE_TAX = Prisma.sql`COALESCE(
  (SELECT SUM(olt.amount) FROM "OrderLineTax" olt WHERE olt."orderItemId" = oi.id),
  oi."unitTax" * oi.quantity,
  0
)`;
const LINE_EX_TAX = Prisma.sql`(${LINE_CHARGED} - ${LINE_TAX})`;
// The same share of a refunded line amount.
const REFUND_EX_TAX = Prisma.sql`(CASE WHEN ${LINE_CHARGED} = 0 THEN 0 ELSE ${decimalQuotient(
  Prisma.sql`rl.amount * ${LINE_EX_TAX}`,
  LINE_CHARGED,
)} END)`;

const CUSTOMER_KEY = Prisma.sql`COALESCE(o."userId", 'guest:' || ${sha256Hex(Prisma.sql`o."guestPhone"`)})`;

/** Orders whose first accepted payment falls in the range, with when. */
function paidOrders({ from, to }: DayRange): Prisma.Sql {
  return Prisma.sql`
    SELECT intent."orderId", MIN(${RECOGNISED_AT}) AS "paidAt"
    FROM "PaymentAttempt" pa
    JOIN "PaymentIntent" intent ON intent.id = pa."intentId"
    LEFT JOIN "CashCollection" cc ON cc."attemptId" = pa.id
    WHERE ${ACCEPTED}
    GROUP BY intent."orderId"
    HAVING MIN(${RECOGNISED_AT}) >= ${sqlDay(from)} AND MIN(${RECOGNISED_AT}) < ${sqlDay(to)}
  `;
}

/** Refunds of accepted payments processed in the range, with their day and order. */
function processedRefunds({ from, to }: DayRange): Prisma.Sql {
  return Prisma.sql`
    SELECT r.id, r.amount, r."shippingAmount", r."taxAmount", r.reason, CAST(r."updatedAt" AS DATE) AS day,
      intent."orderId"
    FROM "Refund" r
    JOIN "PaymentAttempt" pa ON pa.id = r."attemptId"
    JOIN "PaymentIntent" intent ON intent.id = pa."intentId"
    WHERE r.status = 'PROCESSED' AND ${ACCEPTED}
      AND r."updatedAt" >= ${sqlDay(from)} AND r."updatedAt" < ${sqlDay(to)}
  `;
}

// Units and amount of an order line (oi) given back by processed refund lines.
const PROCESSED_REFUND_LINES = Prisma.sql`"RefundLine" rl JOIN "Refund" other ON other.id = rl."refundId"
  WHERE rl."orderItemId" = oi.id AND other.status = 'PROCESSED'`;

/**
 * The order lines each refund of `refunds` (a CTE named so) gives money back for: its RefundLines, or, for the refund
 * of a paid order cancelled before dispatch (ORDER_CANCELLED, recorded without lines), every unit of each line not
 * refunded by another processed refund, with the line's charge not yet refunded, scaled down when the refund's goods
 * amount is smaller. What no line takes (delivery) stays unallocated. Lines with nothing left to charge make the scale
 * NULL, which PostgreSQL's LEAST skips and MySQL's returns, hence the COALESCE.
 */
const REFUND_ALLOCATIONS = Prisma.sql`
  SELECT rl."refundId", rl."orderItemId", rl.quantity, rl.amount
  FROM refunds r JOIN "RefundLine" rl ON rl."refundId" = r.id
  UNION ALL
  SELECT c."refundId", c."orderItemId", c.units,
    ROUND(c.charge * LEAST(1, COALESCE(${decimalQuotient(
      Prisma.sql`c."goodsAmount"`,
      Prisma.sql`NULLIF(sum(c.charge) OVER (PARTITION BY c."refundId"), 0)`,
    )}, 1)), 2)
  FROM (
    SELECT r.id AS "refundId", r.amount - r."shippingAmount" AS "goodsAmount", oi.id AS "orderItemId",
      oi.quantity - COALESCE((SELECT sum(rl.quantity) FROM ${PROCESSED_REFUND_LINES}), 0) AS units,
      ${LINE_CHARGED} - COALESCE((SELECT sum(rl.amount) FROM ${PROCESSED_REFUND_LINES}), 0) AS charge
    FROM refunds r
    JOIN "OrderItem" oi ON oi."orderId" = r."orderId"
    WHERE r.reason = 'ORDER_CANCELLED' AND NOT EXISTS (SELECT 1 FROM "RefundLine" own WHERE own."refundId" = r.id)
  ) c
  WHERE c.units > 0
`;

// An aggregate of the lines (oi), or the discount of the adjustments (a) matching `condition`, of the paid order o.
// Correlated subqueries, not grouped derived tables joined on the order: MariaDB turns those into lateral tables and
// runs the CTEs inside them again for every order.
const orderLines = (aggregate: Prisma.Sql) =>
  Prisma.sql`(SELECT ${aggregate} FROM "OrderItem" oi WHERE oi."orderId" = o.id)`;
const orderAdjustments = (condition: Prisma.Sql) =>
  Prisma.sql`(SELECT -COALESCE(sum(CASE WHEN ${condition} THEN a.amount END), 0)
    FROM "OrderAdjustment" a WHERE a."orderId" = o.id)`;

/** Each day of the range as a row, so a day without sales still gets its zeros. */
function rangeDays(range: DayRange): Prisma.Sql {
  return Prisma.join(
    daysOf(range).map((day) => Prisma.sql`SELECT ${sqlDay(day)} AS day`),
    ' UNION ALL ',
  );
}

/** A day of AnalyticsDailySales as computed; the counts come back as each database types them. */
interface SalesDayRow {
  day: Date;
  paidOrders: unknown;
  unitsSold: unknown;
  refundCount: unknown;
  ordersPlaced: unknown;
  grossRevenue: Prisma.Decimal;
  itemSales: Prisma.Decimal;
  itemDiscounts: Prisma.Decimal;
  orderDiscounts: Prisma.Decimal;
  loyaltyDiscounts: Prisma.Decimal;
  shipping: Prisma.Decimal;
  shippingDiscounts: Prisma.Decimal;
  tax: Prisma.Decimal;
  refunds: Prisma.Decimal;
  refundedShipping: Prisma.Decimal;
  refundedTax: Prisma.Decimal;
  unallocatedRefunds: Prisma.Decimal;
}

/**
 * Rebuilds the daily rollups of whole UTC days (P8-A) from the order, payment, refund and stock tables. Each table is
 * rewritten for the range, so a re-run gives the same rows. Day boundaries are UTC: stored timestamps are UTC and
 * Ghana keeps UTC all year. Every value is computed in SQL decimals, never in floating point, and the SQL runs
 * unchanged on PostgreSQL, MySQL and MariaDB (ADR-0018).
 */
@Injectable()
export class AnalyticsRollupRepository {
  async rebuild(tx: Tx, range: DayRange, computedAt: Date): Promise<void> {
    await this.rebuildSales(tx, range, computedAt);
    await this.rebuildVariants(tx, range);
    await this.rebuildPromotions(tx, range);
    await this.rebuildCustomers(tx, range);
  }

  /**
   * One row per day of the range, zeros included, so a report can tell a quiet day from a day never computed. Each is
   * upserted, so the funnel counters the job copied in earlier stay.
   */
  private async rebuildSales(tx: Tx, range: DayRange, computedAt: Date): Promise<void> {
    const { from, to } = range;
    const days = await tx.$queryRaw<SalesDayRow[]>`
      WITH paid AS (${paidOrders(range)}),
      refunds AS (${processedRefunds(range)}),
      allocations AS (${REFUND_ALLOCATIONS}),
      paid_orders AS (
        SELECT CAST(p."paidAt" AS DATE) AS day, o."grandTotal", o."shippingTotal", o."taxTotal",
          ${orderLines(Prisma.sql`sum(oi.quantity)`)} AS units,
          ${orderLines(Prisma.sql`sum(${LINE_CHARGED})`)} AS sales,
          ${orderLines(Prisma.sql`sum(oi."unitDiscount" * oi.quantity)`)} AS discounts,
          ${orderAdjustments(
            Prisma.sql`a."orderItemId" IS NULL AND a.target = 'MERCHANDISE' AND a.type <> 'LOYALTY_POINTS'`,
          )} AS "orderDiscounts",
          ${orderAdjustments(Prisma.sql`a.type = 'LOYALTY_POINTS'`)} AS loyalty,
          ${orderAdjustments(Prisma.sql`a.target = 'SHIPPING'`)} AS "shippingDiscounts"
        FROM paid p
        JOIN "Order" o ON o.id = p."orderId"
      ),
      order_days AS (
        SELECT day,
          count(*) AS "paidOrders",
          sum("grandTotal") AS "grossRevenue",
          sum(COALESCE("shippingTotal", 0)) AS shipping,
          sum(COALESCE("taxTotal", 0)) AS tax,
          COALESCE(sum(units), 0) AS "unitsSold",
          COALESCE(sum(sales), 0) AS "itemSales",
          COALESCE(sum(discounts), 0) AS "itemDiscounts",
          sum("orderDiscounts") AS "orderDiscounts",
          sum(loyalty) AS "loyaltyDiscounts",
          sum("shippingDiscounts") AS "shippingDiscounts"
        FROM paid_orders
        GROUP BY day
      ),
      refund_days AS (
        SELECT day,
          sum(refund) AS "refundCount",
          sum(amount) AS refunds,
          sum(shipping) AS "refundedShipping",
          sum(tax) AS "refundedTax",
          sum(unallocated) AS "unallocatedRefunds"
        FROM (
          SELECT r.day, 1 AS refund, r.amount, r."shippingAmount" AS shipping, COALESCE(r."taxAmount", 0) AS tax,
            r.amount - r."shippingAmount" AS unallocated
          FROM refunds r
          UNION ALL
          SELECT r.day, 0, 0, 0, 0, -al.amount
          FROM refunds r JOIN allocations al ON al."refundId" = r.id
        ) refund_parts
        GROUP BY day
      ),
      placed_days AS (
        SELECT CAST(o."createdAt" AS DATE) AS day, count(*) AS "ordersPlaced"
        FROM "Order" o
        WHERE o.deleted = false AND o."createdAt" >= ${sqlDay(from)} AND o."createdAt" < ${sqlDay(to)}
        GROUP BY 1
      )
      SELECT d.day,
        COALESCE(od."paidOrders", 0) AS "paidOrders", COALESCE(od."unitsSold", 0) AS "unitsSold",
        COALESCE(od."grossRevenue", 0) AS "grossRevenue", COALESCE(od."itemSales", 0) AS "itemSales",
        COALESCE(od."itemDiscounts", 0) AS "itemDiscounts", COALESCE(od."orderDiscounts", 0) AS "orderDiscounts",
        COALESCE(od."loyaltyDiscounts", 0) AS "loyaltyDiscounts", COALESCE(od.shipping, 0) AS shipping,
        COALESCE(od."shippingDiscounts", 0) AS "shippingDiscounts", COALESCE(od.tax, 0) AS tax,
        COALESCE(rd."refundCount", 0) AS "refundCount", COALESCE(rd.refunds, 0) AS refunds,
        COALESCE(rd."refundedShipping", 0) AS "refundedShipping", COALESCE(rd."refundedTax", 0) AS "refundedTax",
        COALESCE(rd."unallocatedRefunds", 0) AS "unallocatedRefunds",
        COALESCE(pd."ordersPlaced", 0) AS "ordersPlaced"
      FROM (${rangeDays(range)}) d
      LEFT JOIN order_days od ON od.day = d.day
      LEFT JOIN refund_days rd ON rd.day = d.day
      LEFT JOIN placed_days pd ON pd.day = d.day
      ORDER BY d.day
    `;
    for (const { day, paidOrders, unitsSold, refundCount, ordersPlaced, ...amounts } of days) {
      const values = {
        ...amounts,
        paidOrders: rawInteger(paidOrders, 'paidOrders'),
        unitsSold: rawInteger(unitsSold, 'unitsSold'),
        refundCount: rawInteger(refundCount, 'refundCount'),
        ordersPlaced: rawInteger(ordersPlaced, 'ordersPlaced'),
        computedAt,
      };
      await tx.analyticsDailySales.upsert({ where: { day }, create: { day, ...values }, update: values });
    }
  }

  /**
   * Sales on the order's paid day, line refunds (a cancelled order's refund over its lines) on the refund's day,
   * restocks (a paid order cancelled before dispatch, or returned goods put back on the shelf) on the movement's day at
   * the line's snapshotted cost: one row per movement, its product and cost read from the order's lines of the variant.
   */
  private async rebuildVariants(tx: Tx, range: DayRange): Promise<void> {
    const { from, to } = range;
    await tx.$executeRaw`DELETE FROM "AnalyticsDailyVariant" WHERE day >= ${sqlDay(from)} AND day < ${sqlDay(to)}`;
    await tx.$executeRaw`
      INSERT INTO "AnalyticsDailyVariant" (
        day, "variantId", "productId", "unitsSold", sales, "unitsRefunded", refunds, "unitsRestocked",
        "costedNetSales", cogs, "unknownCostUnits", "unknownCostNetSales"
      )
      WITH paid AS (${paidOrders(range)}),
      refunds AS (${processedRefunds(range)}),
      allocations AS (${REFUND_ALLOCATIONS}),
      restocks AS (
        SELECT m."createdAt", m."variantId", m."onHandDelta",
          (SELECT MIN(oi."productId") FROM "OrderItem" oi
            WHERE oi."orderId" = COALESCE(rr."orderId", m."refId") AND oi."variantId" = m."variantId") AS "productId",
          (SELECT MAX(oi."unitCost") FROM "OrderItem" oi
            WHERE oi."orderId" = COALESCE(rr."orderId", m."refId") AND oi."variantId" = m."variantId") AS "unitCost"
        FROM "StockMovement" m
        LEFT JOIN "ReturnRequest" rr ON m."refType" = 'ReturnRequest' AND rr.id = m."refId"
        WHERE m.reason = 'RETURN_RESTOCK' AND m."refType" IN ('Order', 'ReturnRequest')
          AND m."createdAt" >= ${sqlDay(from)} AND m."createdAt" < ${sqlDay(to)}
          AND EXISTS (
            SELECT 1 FROM "PaymentIntent" intent JOIN "PaymentAttempt" pa ON pa."intentId" = intent.id
            WHERE intent."orderId" = COALESCE(rr."orderId", m."refId") AND ${ACCEPTED}
          )
      ),
      facts AS (
        SELECT CAST(p."paidAt" AS DATE) AS day, oi."variantId", oi."productId",
          oi.quantity AS "unitsSold", ${LINE_CHARGED} AS sales, 0 AS "unitsRefunded",
          CAST(0 AS DECIMAL(14, 2)) AS refunds, 0 AS "unitsRestocked",
          CASE WHEN oi."unitCost" IS NOT NULL THEN ${LINE_EX_TAX} ELSE 0 END AS "costedNetSales",
          COALESCE(oi."unitCost" * oi.quantity, 0) AS cogs,
          CASE WHEN oi."unitCost" IS NULL THEN oi.quantity ELSE 0 END AS "unknownCostUnits",
          CASE WHEN oi."unitCost" IS NULL THEN ${LINE_EX_TAX} ELSE 0 END AS "unknownCostNetSales"
        FROM paid p JOIN "OrderItem" oi ON oi."orderId" = p."orderId"
        UNION ALL
        SELECT r.day, oi."variantId", oi."productId",
          0, 0, rl.quantity, rl.amount, 0,
          CASE WHEN oi."unitCost" IS NOT NULL THEN -${REFUND_EX_TAX} ELSE 0 END,
          0, 0,
          CASE WHEN oi."unitCost" IS NULL THEN -${REFUND_EX_TAX} ELSE 0 END
        FROM refunds r
        JOIN allocations rl ON rl."refundId" = r.id
        JOIN "OrderItem" oi ON oi.id = rl."orderItemId"
        UNION ALL
        SELECT CAST(m."createdAt" AS DATE), m."variantId", m."productId",
          0, 0, 0, 0, m."onHandDelta",
          0, -COALESCE(m."onHandDelta" * m."unitCost", 0), 0, 0
        FROM restocks m
        WHERE m."productId" IS NOT NULL
      )
      SELECT day, "variantId", MIN("productId"), sum("unitsSold"), sum(sales), sum("unitsRefunded"),
        sum(refunds), sum("unitsRestocked"), ROUND(sum("costedNetSales"), 2), sum(cogs),
        sum("unknownCostUnits"), ROUND(sum("unknownCostNetSales"), 2)
      FROM facts
      GROUP BY day, "variantId"
    `;
  }

  private async rebuildPromotions(tx: Tx, range: DayRange): Promise<void> {
    const { from, to } = range;
    await tx.$executeRaw`DELETE FROM "AnalyticsDailyPromotion" WHERE day >= ${sqlDay(from)} AND day < ${sqlDay(to)}`;
    await tx.$executeRaw`
      INSERT INTO "AnalyticsDailyPromotion" (day, "promotionId", "couponCode", orders, discount, revenue, units)
      WITH paid AS (${paidOrders(range)}),
      used AS (
        SELECT CAST(p."paidAt" AS DATE) AS day, a."orderId", a."sourceId" AS "promotionId",
          COALESCE(MAX(a.code), '') AS "couponCode", -sum(a.amount) AS discount
        FROM paid p JOIN "OrderAdjustment" a ON a."orderId" = p."orderId"
        WHERE a."sourceId" IS NOT NULL AND a.type <> 'LOYALTY_POINTS'
        GROUP BY 1, 2, 3
      )
      SELECT u.day, u."promotionId", u."couponCode", count(*), sum(u.discount), sum(o."grandTotal"),
        COALESCE(sum(red.units), 0)
      FROM used u
      JOIN "Order" o ON o.id = u."orderId"
      LEFT JOIN "Redemption" red ON red."orderId" = u."orderId" AND red."promotionId" = u."promotionId"
      GROUP BY 1, 2, 3
    `;
  }

  private async rebuildCustomers(tx: Tx, range: DayRange): Promise<void> {
    const { from, to } = range;
    await tx.$executeRaw`DELETE FROM "AnalyticsDailyCustomer" WHERE day >= ${sqlDay(from)} AND day < ${sqlDay(to)}`;
    await tx.$executeRaw`
      INSERT INTO "AnalyticsDailyCustomer" (day, "customerKey", orders, revenue, refunds)
      WITH paid AS (${paidOrders(range)}),
      facts AS (
        SELECT CAST(p."paidAt" AS DATE) AS day, ${CUSTOMER_KEY} AS "customerKey", 1 AS orders,
          o."grandTotal" AS revenue, CAST(0 AS DECIMAL(14, 2)) AS refunds
        FROM paid p JOIN "Order" o ON o.id = p."orderId"
        UNION ALL
        SELECT r.day, ${CUSTOMER_KEY}, 0, 0, r.amount
        FROM (${processedRefunds(range)}) r JOIN "Order" o ON o.id = r."orderId"
      )
      SELECT day, "customerKey", sum(orders), sum(revenue), sum(refunds)
      FROM facts
      WHERE "customerKey" IS NOT NULL
      GROUP BY 1, 2
    `;
  }

  async setCounter(tx: Tx, column: 'cartsStarted' | 'checkoutQuotes', day: Date, count: number): Promise<void> {
    await tx.analyticsDailySales.updateMany({ where: { day }, data: { [column]: count } });
  }
}
