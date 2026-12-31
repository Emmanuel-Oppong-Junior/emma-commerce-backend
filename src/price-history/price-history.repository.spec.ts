import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PriceHistoryRepository, REPRICE_UPDATE_BATCH, repriceFromBasePrice } from './price-history.repository';

describe('PriceHistoryRepository', () => {
  const prisma = { priceChange: { findMany: jest.fn(), count: jest.fn() } };
  const repository = new PriceHistoryRepository(prisma as unknown as PrismaService);

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.priceChange.findMany.mockResolvedValue([]);
    prisma.priceChange.count.mockResolvedValue(0);
  });

  describe('append', () => {
    it('writes every change in the store currency with the origin, on the transaction', async () => {
      const tx = {
        store: { findUniqueOrThrow: jest.fn().mockResolvedValue({ currency: 'GHS' }) },
        priceChange: { createMany: jest.fn().mockResolvedValue({ count: 2 }) },
      };
      const origin = { source: 'VARIANT_CREATED' as const, actorId: 'admin1', reason: null };

      await repository.append(
        tx as unknown as Prisma.TransactionClient,
        'v1',
        [
          { field: 'BASE_PRICE', oldValue: null, newValue: new Prisma.Decimal('10.00') },
          { field: 'PRICE', oldValue: null, newValue: new Prisma.Decimal('11.50') },
        ],
        origin,
      );

      expect(tx.store.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { singleton: true },
        select: { currency: true },
      });
      expect(tx.priceChange.createMany).toHaveBeenCalledWith({
        data: [
          {
            variantId: 'v1',
            field: 'BASE_PRICE',
            oldValue: null,
            newValue: new Prisma.Decimal('10.00'),
            currency: 'GHS',
            ...origin,
          },
          {
            variantId: 'v1',
            field: 'PRICE',
            oldValue: null,
            newValue: new Prisma.Decimal('11.50'),
            currency: 'GHS',
            ...origin,
          },
        ],
      });
    });
  });

  describe('findPage', () => {
    it('filters by product through the variant and by [from, to), newest first', async () => {
      const from = new Date('2026-11-01T00:00:00.000Z');
      const to = new Date('2026-12-01T00:00:00.000Z');

      await repository.findPage({ productId: 'p1', from, to }, { take: 11, after: 'pc9' });

      const where = { variantId: undefined, variant: { productId: 'p1' }, createdAt: { gte: from, lt: to } };
      expect(prisma.priceChange.findMany).toHaveBeenCalledWith({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 11,
        cursor: { id: 'pc9' },
        skip: 1,
      });
      expect(prisma.priceChange.count).toHaveBeenCalledWith({ where });
    });

    it('lists every change without filters', async () => {
      await repository.findPage({}, { take: 51 });

      expect(prisma.priceChange.findMany).toHaveBeenCalledWith({
        where: { variantId: undefined },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 51,
      });
    });
  });

  describe('repriceFromBasePrice', () => {
    const origin = { source: 'TAX_RATE_CHANGE' as const, actorId: 'admin1', reason: "it's due" };
    const dec = (value: string) => new Prisma.Decimal(value);
    const variant = (id: string, oldPrice: string | null, newPrice: string) => ({
      id,
      oldPrice: oldPrice === null ? null : dec(oldPrice),
      newPrice: dec(newPrice),
    });
    const buildDb = (variants: ReturnType<typeof variant>[]) => ({
      $queryRaw: jest.fn().mockResolvedValue(variants),
      $executeRaw: jest.fn().mockResolvedValue(1),
      store: { findUniqueOrThrow: jest.fn().mockResolvedValue({ currency: 'GHS' }) },
      priceChange: { createMany: jest.fn().mockResolvedValue({ count: variants.length }) },
    });
    const flat = (sql: Prisma.Sql) => sql.sql.replace(/\s+/g, ' ').trim();
    const scope = Prisma.sql`"productId" = ${'prod1'}`;

    it('locks the scoped variants with a base price and computes each new price in exact decimals', async () => {
      const db = buildDb([]);

      await repriceFromBasePrice(db as unknown as Prisma.TransactionClient, scope, dec('0.15'), origin);

      const [query] = db.$queryRaw.mock.calls[0] as [Prisma.Sql];
      expect(flat(query)).toBe(
        'SELECT "id", "price" AS "oldPrice", ROUND("basePrice" * CAST(? AS DECIMAL(20, 6)), 2) AS "newPrice" ' +
          'FROM "Variant" WHERE "productId" = ? AND "basePrice" IS NOT NULL ORDER BY "id" FOR UPDATE',
      );
      expect(query.values).toEqual([dec('1.15'), 'prod1']);
      expect(query.values[0]).toBeInstanceOf(Prisma.Decimal);
    });

    it('updates and records only the prices that move, with the origin, in the store currency', async () => {
      const db = buildDb([
        variant('v1', '10.00', '11.50'),
        variant('v2', '23.00', '23.00'),
        variant('v3', null, '5.75'),
      ]);

      await repriceFromBasePrice(db as unknown as Prisma.TransactionClient, scope, dec('0.15'), origin);

      expect(db.$executeRaw).toHaveBeenCalledTimes(1);
      const [update] = db.$executeRaw.mock.calls[0] as [Prisma.Sql];
      expect(flat(update)).toBe(
        'UPDATE "Variant" SET "price" = ROUND("basePrice" * CAST(? AS DECIMAL(20, 6)), 2), ' +
          '"updatedAt" = CURRENT_TIMESTAMP(3) WHERE "id" IN (?,?)',
      );
      expect(update.values).toEqual([dec('1.15'), 'v1', 'v3']);
      expect(db.priceChange.createMany).toHaveBeenCalledWith({
        data: [
          {
            variantId: 'v1',
            field: 'PRICE',
            oldValue: dec('10.00'),
            newValue: dec('11.50'),
            currency: 'GHS',
            ...origin,
          },
          { variantId: 'v3', field: 'PRICE', oldValue: null, newValue: dec('5.75'), currency: 'GHS', ...origin },
        ],
      });
    });

    it('writes nothing when no price moves', async () => {
      const db = buildDb([variant('v1', '11.50', '11.5')]);

      await repriceFromBasePrice(db as unknown as Prisma.TransactionClient, scope, dec('0.15'), origin);

      expect(db.$executeRaw).not.toHaveBeenCalled();
      expect(db.priceChange.createMany).not.toHaveBeenCalled();
    });

    it(`updates ${REPRICE_UPDATE_BATCH} variants per statement`, async () => {
      const many = Array.from({ length: REPRICE_UPDATE_BATCH + 1 }, (_, i) => variant(`v${i}`, '1.00', '1.15'));
      const db = buildDb(many);

      await repriceFromBasePrice(db as unknown as Prisma.TransactionClient, scope, dec('0.15'), origin);

      const updates = db.$executeRaw.mock.calls.map(([update]) => (update as Prisma.Sql).values.slice(1));
      expect(updates.map((ids) => ids.length)).toEqual([REPRICE_UPDATE_BATCH, 1]);
      expect(updates.flat()).toEqual(many.map(({ id }) => id));
      expect(db.priceChange.createMany).toHaveBeenCalledTimes(1);
    });
  });
});
