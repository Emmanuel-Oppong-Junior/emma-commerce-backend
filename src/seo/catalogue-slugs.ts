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

/** Bases looked up per query: Prisma builds a query of hundreds of OR conditions slowly (500 took 2 s, 50 took 50 ms). */
const BASES_PER_QUERY = 50;

/**
 * A batch insert runs in the port's transaction here, where PostgreSQL needs none: 500 products took over 4 s on a
 * loaded MySQL 8.4, past Prisma's default 5 s once the slugs are looked up.
 */
const BATCH_TRANSACTION = { timeout: 60_000 };

const mysqlSlugs: CatalogueSlugWriting = {
  create: (db, kind, row, write) =>
    db.$transaction(async (tx) => {
      const [filled] = await fillSlugs(tx, kind, [row]);
      return write(tx, filled);
    }),
  createMany: (db, kind, rows, write) =>
    db.$transaction(async (tx) => write(tx, await fillSlugs(tx, kind, rows)), BATCH_TRANSACTION),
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
 * The rows with their slugs, as seo_slug_before_insert gives them row by row: an empty one becomes the first candidate
 * of the name's base that no row of the kind, earlier row of the batch or old slug of the kind has, under the kind's
 * lock until the transaction ends; an explicit one drops its redirect. Every taken candidate is read before any
 * redirect goes, as an earlier row of a PostgreSQL insert sees the redirect a later row drops.
 */
async function fillSlugs<R extends SluggedRow>(tx: Db, kind: SlugEntityType, rows: readonly R[]): Promise<R[]> {
  const bases = rows.map((row) => (row.slug ? null : slugBase(row.name, SLUG_FALLBACKS[kind])));
  const taken = new Set<string>();
  const wanted = [...new Set(bases.filter((base): base is string => base !== null))];
  if (wanted.length > 0) {
    await mysqlLocks.lock(tx, { hashtext: `seo_unique_slug:${kind}` });
    for (let at = 0; at < wanted.length; at += BASES_PER_QUERY) {
      for (const slug of await takenSlugs(tx, kind, wanted.slice(at, at + BASES_PER_QUERY))) taken.add(slug);
    }
  }
  const filled = rows.map((row, index) => {
    const base = bases[index];
    if (base === null) {
      taken.add(row.slug as string);
      return row;
    }
    let attempt = 1;
    while (taken.has(slugCandidate(base, attempt))) attempt += 1;
    const slug = slugCandidate(base, attempt);
    taken.add(slug);
    return { ...row, slug };
  });
  const explicit = rows.flatMap((row, index) => (bases[index] === null ? [row.slug as string] : []));
  if (explicit.length > 0)
    await tx.slugRedirect.deleteMany({ where: { entityType: kind, fromSlug: { in: explicit } } });
  return filled;
}

/** Every candidate of the bases that a row of the kind has, or that is an old slug of the kind. */
async function takenSlugs(tx: Db, kind: SlugEntityType, bases: string[]): Promise<string[]> {
  const where = { OR: bases.flatMap((base) => [{ slug: base }, { slug: { startsWith: `${base}-` } }]) };
  const select = { slug: true } as const;
  const current = await {
    PRODUCT: () => tx.product.findMany({ where, select }),
    CATEGORY: () => tx.category.findMany({ where, select }),
    SUB_CATEGORY: () => tx.subCategory.findMany({ where, select }),
    BRAND: () => tx.brand.findMany({ where, select }),
    COLLECTION: () => tx.collection.findMany({ where, select }),
  }[kind]();
  const redirects = await tx.slugRedirect.findMany({
    where: {
      entityType: kind,
      OR: bases.flatMap((base) => [{ fromSlug: base }, { fromSlug: { startsWith: `${base}-` } }]),
    },
    select: { fromSlug: true },
  });
  return [...current.map((row) => row.slug), ...redirects.map((redirect) => redirect.fromSlug)];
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
