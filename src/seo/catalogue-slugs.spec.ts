import { Prisma, SlugEntityType } from '../generated/prisma/client';
import { catalogueSlugsFor } from './catalogue-slugs';
import { lockSlot } from '../prisma/dialects/transaction-locks';

const MODELS = ['product', 'category', 'subCategory', 'brand', 'collection'] as const;

/**
 * A MySQL transaction over rows of every slugged kind holding `slugs` and SlugRedirect rows holding `redirects` (each
 * row of one kind, so the queries' kind does not matter here). `$transaction` runs the work on the same fake.
 */
function fakeDb(slugs: string[] = [], redirects: string[] = [], current: string | null = 'old-slug') {
  const matching = (values: string[], where: { OR: { [column: string]: string | { startsWith: string } }[] }) =>
    values.filter((value) =>
      where.OR.some((condition) => {
        const filter = Object.values(condition)[0];
        return typeof filter === 'string' ? value === filter : value.startsWith(filter.startsWith);
      }),
    );
  const queries: string[] = [];
  const db: Record<string, unknown> = {
    $queryRaw: jest.fn(async (sql: Prisma.Sql) => {
      queries.push(sql.sql.replace(/\s+/g, ' ').trim());
      if (sql.sql.includes('"TransactionLock"')) return [{ id: sql.values[0] }];
      return current === null ? [] : [{ slug: current }];
    }),
    slugRedirect: {
      findMany: jest.fn(async ({ where }) => matching(redirects, where).map((fromSlug) => ({ fromSlug }))),
      deleteMany: jest.fn(async () => ({ count: 0 })),
      create: jest.fn(async ({ data }) => data),
    },
  };
  for (const model of MODELS) {
    db[model] = { findMany: jest.fn(async ({ where }) => matching(slugs, where).map((slug) => ({ slug }))) };
  }
  db.$transaction = jest.fn(async (work: (tx: unknown) => unknown) => work(db));
  return { db: db as never as Prisma.TransactionClient, queries, fake: db as Record<string, any> };
}

describe('CatalogueSlugs on PostgreSQL', () => {
  const slugs = catalogueSlugsFor('postgresql');
  // Any query would fail: the triggers do the work, so the writes run as they are.
  const db = {} as Prisma.TransactionClient;

  it('creates rows as given', async () => {
    const write = jest.fn(async (_db: unknown, row: unknown) => row);
    await expect(slugs.create(db, 'PRODUCT', { name: 'Laptop' }, write)).resolves.toEqual({ name: 'Laptop' });
    expect(write).toHaveBeenCalledWith(db, { name: 'Laptop' });

    const many = jest.fn(async (_db: unknown, rows: unknown[]) => rows.length);
    await expect(slugs.createMany(db, 'BRAND', [{ name: 'A' }, { name: 'B' }], many)).resolves.toBe(2);
    expect(many).toHaveBeenCalledWith(db, [{ name: 'A' }, { name: 'B' }]);
  });

  it('updates as given', async () => {
    const write = jest.fn(async () => 'updated');
    await expect(slugs.update(db, 'CATEGORY', 'c1', 'new-slug', write)).resolves.toBe('updated');
    expect(write).toHaveBeenCalledWith(db);
  });
});

describe('CatalogueSlugs on MySQL', () => {
  const slugs = catalogueSlugsFor('mysql');
  const insertRow = async (
    db: Prisma.TransactionClient,
    row: { name: string; slug?: string },
    kind: SlugEntityType = 'PRODUCT',
  ) => slugs.create(db, kind, row, async (_tx, filled) => filled.slug);

  it("makes the slug from the name under the kind's transaction lock", async () => {
    const { db, queries } = fakeDb();

    await expect(insertRow(db, { name: 'Crème Brûlée' })).resolves.toBe('creme-brulee');

    expect(queries).toEqual(['SELECT id FROM "TransactionLock" WHERE id = ? FOR UPDATE']);
    expect((db.$queryRaw as jest.Mock).mock.calls[0][0].values).toEqual([
      lockSlot({ hashtext: 'seo_unique_slug:PRODUCT' }),
    ]);
  });

  it('takes the first candidate that no row has and that is no old slug of the kind', async () => {
    const { db, fake } = fakeDb(['laptop', 'laptop-3', 'laptops'], ['laptop-2']);

    await expect(insertRow(db, { name: 'Laptop' })).resolves.toBe('laptop-4');

    expect(fake.product.findMany).toHaveBeenCalledWith({
      where: { OR: [{ slug: 'laptop' }, { slug: { startsWith: 'laptop-' } }] },
      select: { slug: true },
    });
    expect(fake.slugRedirect.findMany).toHaveBeenCalledWith({
      where: { entityType: 'PRODUCT', OR: [{ fromSlug: 'laptop' }, { fromSlug: { startsWith: 'laptop-' } }] },
      select: { fromSlug: true },
    });
  });

  it("uses the kind's fallback for a name without letters or digits", async () => {
    const { db } = fakeDb(['subcategory']);

    await expect(insertRow(db, { name: '東京' }, 'SUB_CATEGORY')).resolves.toBe('subcategory-2');
  });

  it('keeps an explicit slug and drops its redirect, without taking the lock', async () => {
    const { db, fake, queries } = fakeDb([], ['shoes']);

    await expect(insertRow(db, { name: 'Trainers', slug: 'shoes' })).resolves.toBe('shoes');

    expect(fake.slugRedirect.deleteMany).toHaveBeenCalledWith({
      where: { entityType: 'PRODUCT', fromSlug: { in: ['shoes'] } },
    });
    expect(queries).toEqual([]);
  });

  it('gives equal names in one batch base, base-2, ... in order, around explicit slugs of the batch', async () => {
    const { db, fake } = fakeDb(['mug']);
    const write = jest.fn(async (_tx: unknown, rows: { name: string; slug?: string }[]) => rows.map((r) => r.slug));

    const written = await slugs.createMany(
      db,
      'COLLECTION',
      [{ name: 'Mug' }, { name: 'Other', slug: 'mug-3' }, { name: 'MUG' }, { name: 'Tea' }],
      write,
    );

    expect(written).toEqual(['mug-2', 'mug-3', 'mug-4', 'tea']);
    expect(fake.collection.findMany).toHaveBeenCalledTimes(1);
    expect(fake.collection.findMany.mock.calls[0][0].where.OR).toEqual([
      { slug: 'mug' },
      { slug: { startsWith: 'mug-' } },
      { slug: 'tea' },
      { slug: { startsWith: 'tea-' } },
    ]);
    expect(fake.slugRedirect.deleteMany).toHaveBeenCalledWith({
      where: { entityType: 'COLLECTION', fromSlug: { in: ['mug-3'] } },
    });
    expect(fake.$transaction).toHaveBeenCalledTimes(1);
  });

  it('treats an old slug a later row of the batch takes back as taken by the rows before it, like the trigger', async () => {
    const { db } = fakeDb([], ['shoes']);
    const write = jest.fn(async (_tx: unknown, rows: { name: string; slug?: string }[]) => rows.map((r) => r.slug));

    const written = await slugs.createMany(
      db,
      'PRODUCT',
      [{ name: 'Shoes' }, { name: 'Trainers', slug: 'shoes' }, { name: 'Shoes' }],
      write,
    );

    expect(written).toEqual(['shoes-2', 'shoes', 'shoes-3']);
  });

  it('looks the bases of a big batch up 50 at a time', async () => {
    const { db, fake } = fakeDb();
    const rows = Array.from({ length: 120 }, (_, index) => ({ name: `Item ${index}` }));

    await slugs.createMany(db, 'BRAND', rows, async () => undefined);

    expect(
      fake.brand.findMany.mock.calls.map(([args]: [{ where: { OR: unknown[] } }]) => args.where.OR.length),
    ).toEqual([100, 100, 40]);
  });

  it("records the old slug as a redirect to the row when an update changes it, after dropping the new one's", async () => {
    const { db, fake, queries } = fakeDb([], [], 'old-slug');
    const write = jest.fn(async () => 'updated');

    await expect(slugs.update(db, 'BRAND', 'b1', { set: 'new-slug' }, write)).resolves.toBe('updated');

    expect(queries).toEqual(['SELECT "slug" FROM "Brand" WHERE "id" = ? FOR UPDATE']);
    expect(fake.slugRedirect.deleteMany).toHaveBeenCalledWith({ where: { entityType: 'BRAND', fromSlug: 'new-slug' } });
    expect(fake.slugRedirect.create).toHaveBeenCalledWith({
      data: { entityType: 'BRAND', fromSlug: 'old-slug', brandId: 'b1' },
    });
    expect(fake.slugRedirect.deleteMany.mock.invocationCallOrder[0]).toBeGreaterThan(write.mock.invocationCallOrder[0]);
  });

  it.each([
    ['no slug in the update', undefined, 'old-slug'],
    ['the same slug', 'old-slug', 'old-slug'],
    ['a row that had no slug yet', 'new-slug', ''],
  ])('records no redirect for %s', async (_case, slug, current) => {
    const { db, fake } = fakeDb([], [], current);

    await slugs.update(db, 'COLLECTION', 'k1', slug, async () => 'updated');

    expect(fake.slugRedirect.create).not.toHaveBeenCalled();
    expect(fake.slugRedirect.deleteMany).not.toHaveBeenCalled();
  });

  it('runs an update that leaves the slug alone as it is, outside any transaction', async () => {
    const { db, fake } = fakeDb();
    const write = jest.fn(async () => 'updated');

    await slugs.update(db, 'PRODUCT', 'p1', undefined, write);

    expect(fake.$transaction).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledWith(db);
  });
});
