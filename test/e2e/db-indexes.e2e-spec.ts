import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { BUILD_DIALECT } from '../../src/prisma/dialects/build-dialect';
import { createTestApp } from '../helpers/app.helper';
import { resetDb, seedMinimal } from '../helpers/db.helper';
import { insertProducts } from '../helpers/catalogue.helper';

const onPostgres = BUILD_DIALECT === 'postgresql';

describe('Hot-query indexes (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const indexNames = async (): Promise<string[]> =>
    onPostgres
      ? (
          await prisma.$queryRaw<{ indexname: string }[]>`SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`
        ).map((r) => r.indexname)
      : (
          await prisma.$queryRaw<{ name: string }[]>`
            SELECT DISTINCT INDEX_NAME AS "name" FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE()`
        ).map((r) => r.name);

  // The test tables are tiny, so the planner would pick a sequential scan anyway; turning it off shows
  // whether a usable index exists for the predicate. MySQL has no such switch: its plan names the index it reads by.
  const planFor = async (sql: string): Promise<string> => {
    if (!onPostgres) {
      const rows = await prisma.$queryRawUnsafe<{ key: string | null }[]>(`EXPLAIN ${sql}`);
      return rows.map((r) => r.key ?? '').join('\n');
    }
    return prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
      const rows = await tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(`EXPLAIN ${sql}`);
      return rows.map((r) => r['QUERY PLAN']).join('\n');
    });
  };

  // On empty tables OrderItem_orderId_idx and OrderItem_productId_orderId_idx cost the same, so the planner picked
  // either. With realistic, analyzed data the single-column index is the cheaper one and the plan is stable.
  const seedOrderItems = async (): Promise<void> => {
    const { userIds } = await seedMinimal(prisma);
    const range = (count: number) => Array.from({ length: count }, (_, i) => i + 1);
    await insertProducts(
      prisma,
      range(200).map((g) => ({ id: `idx_p_${g}`, name: `Index product ${g}` })),
    );
    await prisma.variant.createMany({
      data: range(200).map((g) => ({ id: `idx_v_${g}`, productId: `idx_p_${g}`, sku: `IDX-${g}` })),
    });
    // Order numbers come from the store counter: take a block of 500 and number the orders inside it.
    const { nextOrderNumber } = await prisma.store.update({
      where: { singleton: true },
      data: { nextOrderNumber: { increment: 500 } },
      select: { nextOrderNumber: true },
    });
    const first = nextOrderNumber - 500;
    await prisma.order.createMany({
      data: range(500).map((g) => ({
        id: `idx_o_${g}`,
        orderNumber: first + g - 1,
        userId: userIds.userId,
        currency: 'GHS',
        pricingVersion: 0,
        grandTotal: 10,
        contactEmail: 'index@example.com',
        contactPhone: '0240000000',
      })),
    });
    await prisma.orderItem.createMany({
      data: range(5000).map((g) => ({
        id: `idx_i_${g}`,
        orderId: `idx_o_${(g % 500) + 1}`,
        productId: `idx_p_${(g % 200) + 1}`,
        variantId: `idx_v_${(g % 200) + 1}`,
        productName: 'Index product',
        unitListPrice: 10,
        unitDiscount: 0,
        lineTotal: 10,
      })),
    });
    if (onPostgres) await prisma.$executeRawUnsafe('ANALYZE "OrderItem"');
    else await prisma.$queryRawUnsafe('ANALYZE TABLE "OrderItem"');
  };

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    await resetDb(prisma);
    await seedOrderItems();
  });

  afterAll(async () => {
    await resetDb(prisma);
    await app.close();
  });

  it('has the indexes the order, expiry and analytics queries need', async () => {
    expect(await indexNames()).toEqual(
      expect.arrayContaining(['OrderItem_orderId_idx', 'Order_createdAt_idx', 'Order_status_createdAt_idx']),
    );
  });

  it('no longer keeps indexes that duplicate a unique key or that no query uses', async () => {
    const names = await indexNames();
    for (const dropped of [
      'RefreshToken_tokenHash_idx',
      'Product_sku_idx',
      'Coupon_code_idx',
      'CouponUsage_couponId_idx',
      'Order_userId_idx',
      'Order_deleted_idx',
      'Order_trackingNumber_idx',
      'ReturnRequest_status_idx',
      'InventoryLog_action_idx',
    ]) {
      expect(names).not.toContain(dropped);
    }
  });

  it('loads an order’s items through the orderId index', async () => {
    expect(await planFor(`SELECT * FROM "OrderItem" WHERE "orderId" = 'o1'`)).toContain('OrderItem_orderId_idx');
  });

  // With empty test tables Postgres chooses between equally cheap indexes arbitrarily, so the Order indexes
  // are checked by definition rather than by plan.
  it('indexes Order by createdAt alone and by status then createdAt', async () => {
    if (!onPostgres) {
      const columns = await prisma.$queryRaw<{ name: string; column: string }[]>`
        SELECT INDEX_NAME AS "name", COLUMN_NAME AS "column" FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Order'
          AND INDEX_NAME IN ('Order_createdAt_idx', 'Order_status_createdAt_idx')
        ORDER BY INDEX_NAME, SEQ_IN_INDEX`;
      const columnsOf = (name: string) => columns.filter((c) => c.name === name).map((c) => c.column);

      expect(columnsOf('Order_createdAt_idx')).toEqual(['createdAt']);
      expect(columnsOf('Order_status_createdAt_idx')).toEqual(['status', 'createdAt']);
      return;
    }
    const defs = await prisma.$queryRaw<{ indexname: string; indexdef: string }[]>`
      SELECT indexname, indexdef FROM pg_indexes
      WHERE tablename = 'Order' AND indexname IN ('Order_createdAt_idx', 'Order_status_createdAt_idx')`;
    const byName = Object.fromEntries(defs.map((d) => [d.indexname, d.indexdef]));

    expect(byName['Order_createdAt_idx']).toMatch(/\("createdAt"\)$/);
    expect(byName['Order_status_createdAt_idx']).toMatch(/\(status, "createdAt"\)$/);
  });
});
