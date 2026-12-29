import { Prisma, SlugEntityType } from '../generated/prisma/client';
import { BUILD_DIALECT } from '../prisma/dialects/build-dialect';
import { DatabaseDialect } from '../prisma/dialects/database-dialect';
import { transactionLocksFor } from '../prisma/dialects/transaction-locks';
import { SLUG_FALLBACKS, slugBase, slugCandidate } from './slug-base';

type Db = Prisma.TransactionClient;

/** What a product, category, sub-category, brand or collection being inserted brings: its name, maybe a slug. */
export interface SluggedRow {
  name: string;
  slug?: string;
}

/** The slug an update sets, in any form Prisma takes it; undefined leaves the slug as it is. */
export type SlugUpdate = string | { set?: string } | undefined;

/**
 * Writes of products, categories, sub-categories, brands and collections, with what the slug triggers of
 * 20261217100000_content_seo add to them (ADR-0018 §6): an empty slug is made from the name (the first of base,
 * base-2, ... that no row of the kind has and that is no old slug of the kind), an explicit slug takes the place of
 * the old slug it may be (its redirect goes), and a changed slug leaves the old one as a redirect to the row.
 * On PostgreSQL the triggers do it, so each method only runs `write`; on MySQL it is done here, on the transaction of
 * the write (nested in `db` when that is a transaction).
 */
export interface CatalogueSlugWriting {
  create<R extends SluggedRow, T>(
    db: Db,
    kind: SlugEntityType,
    row: R,
    write: (db: Db, row: R) => Promise<T>,
  ): Promise<T>;
  /** Equal names in one batch get base, base-2, ... in the order of `rows`, as the trigger gives them row by row. */
  createMany<R extends SluggedRow, T>(
    db: Db,
    kind: SlugEntityType,
    rows: readonly R[],
    write: (db: Db, rows: R[]) => Promise<T>,
  ): Promise<T>;
  update<T>(db: Db, kind: SlugEntityType, id: string, slug: SlugUpdate, write: (db: Db) => Promise<T>): Promise<T>;
}

const postgresSlugs: CatalogueSlugWriting = {
  create: (db, _kind, row, write) => write(db, row),
  createMany: (db, _kind, rows, write) => write(db, [...rows]),
  update: (db, _kind, _id, _slug, write) => write(db),
};

const mysqlLocks = transactionLocksFor('mysql');

const TABLES: Readonly<Record<SlugEntityType, string>> = {
  PRODUCT: 'Product',
  CATEGORY: 'Category',
  SUB_CATEGORY: 'SubCategory',
  BRAND: 'Brand',
  COLLECTION: 'Collection',
};

const REDIRECT_TARGETS: Readonly<
  Record<SlugEntityType, (id: string) => Partial<Prisma.SlugRedirectUncheckedCreateInput>>
> = {
  PRODUCT: (id) => ({ productId: id }),
  CATEGORY: (id) => ({ categoryId: id }),
  SUB_CATEGORY: (id) => ({ subCategoryId: id }),
  BRAND: (id) => ({ brandId: id }),
  COLLECTION: (id) => ({ collectionId: id }),
};

const mysqlSlugs: CatalogueSlugWriting = {
  create: (db, kind, row, write) =>
    db.$transaction(async (tx) => {
      const [filled] = await fillSlugs(tx, kind, [row]);
      return write(tx, filled);
    }),
  createMany: (db, kind, rows, write) => db.$transaction(async (tx) => write(tx, await fillSlugs(tx, kind, rows))),
  async update(db, kind, id, slug, write) {
    const next = typeof slug === 'string' ? slug : slug?.set;
    if (next === undefined) return write(db);
    return db.$transaction(async (tx) => {
      const previous = await lockedSlug(tx, kind, id);
      const written = await write(tx);
      if (previous && previous !== next) {
        // The new slug is live again, so its redirect goes; the old one now leads to the row.
        await tx.slugRedirect.deleteMany({ where: { entityType: kind, fromSlug: next } });
        await tx.slugRedirect.create({ data: { entityType: kind, fromSlug: previous, ...REDIRECT_TARGETS[kind](id) } });
      }
      return written;
    });
  },
};

/**
 * The rows with their slugs, as seo_slug_before_insert gives them row by row: an explicit slug drops its redirect;
 * an empty one becomes the first free candidate of the name's base, under the kind's lock until the transaction ends.
 */
async function fillSlugs<R extends SluggedRow>(tx: Db, kind: SlugEntityType, rows: readonly R[]): Promise<R[]> {
  const takenByBase = new Map<string, Set<string>>();
  const earlierRows = new Set<string>();
  let locked = false;
  const filled: R[] = [];
  for (const row of rows) {
    if (row.slug) {
      await tx.slugRedirect.deleteMany({ where: { entityType: kind, fromSlug: row.slug } });
      earlierRows.add(row.slug);
      filled.push(row);
      continue;
    }
    if (!locked) {
      await mysqlLocks.lock(tx, { hashtext: `seo_unique_slug:${kind}` });
      locked = true;
    }
    const base = slugBase(row.name, SLUG_FALLBACKS[kind]);
    let taken = takenByBase.get(base);
    if (!taken) {
      taken = await takenSlugs(tx, kind, base);
      takenByBase.set(base, taken);
    }
    let attempt = 1;
    while (taken.has(slugCandidate(base, attempt)) || earlierRows.has(slugCandidate(base, attempt))) attempt += 1;
    const slug = slugCandidate(base, attempt);
    earlierRows.add(slug);
    filled.push({ ...row, slug });
  }
  return filled;
}

/** Every candidate of the base that a row of the kind has, or that is an old slug of the kind. */
async function takenSlugs(tx: Db, kind: SlugEntityType, base: string): Promise<Set<string>> {
  const where = { OR: [{ slug: base }, { slug: { startsWith: `${base}-` } }] };
  const select = { slug: true } as const;
  const current = await {
    PRODUCT: () => tx.product.findMany({ where, select }),
    CATEGORY: () => tx.category.findMany({ where, select }),
    SUB_CATEGORY: () => tx.subCategory.findMany({ where, select }),
    BRAND: () => tx.brand.findMany({ where, select }),
    COLLECTION: () => tx.collection.findMany({ where, select }),
  }[kind]();
  const redirects = await tx.slugRedirect.findMany({
    where: { entityType: kind, OR: [{ fromSlug: base }, { fromSlug: { startsWith: `${base}-` } }] },
    select: { fromSlug: true },
  });
  return new Set([...current.map((row) => row.slug), ...redirects.map((redirect) => redirect.fromSlug)]);
}

/** The row's slug, its row locked until the transaction ends; null when there is no such row. */
async function lockedSlug(tx: Db, kind: SlugEntityType, id: string): Promise<string | null> {
  const [row] = await tx.$queryRaw<{ slug: string }[]>(
    Prisma.sql`SELECT "slug" FROM ${Prisma.raw(`"${TABLES[kind]}"`)} WHERE "id" = ${id} FOR UPDATE`,
  );
  return row?.slug ?? null;
}

export function catalogueSlugsFor(dialect: DatabaseDialect): CatalogueSlugWriting {
  return dialect === 'postgresql' ? postgresSlugs : mysqlSlugs;
}

export const CatalogueSlugs = catalogueSlugsFor(BUILD_DIALECT);
