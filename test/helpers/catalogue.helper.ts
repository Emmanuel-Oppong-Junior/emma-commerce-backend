import { Prisma } from '../../src/generated/prisma/client';
import { CatalogueSlugs } from '../../src/seo/catalogue-slugs';
import { ProductSearchText } from '../../src/products/search/product-search-text';

// Fixtures insert catalogue rows directly. Their slugs come as the application's do (ADR-0018 §6): from the slug
// trigger on PostgreSQL, from CatalogueSlugs on MySQL; so does a product's search text (ProductSearchText on MySQL).

export function insertProduct(prisma: Prisma.TransactionClient, data: Prisma.ProductCreateArgs['data']) {
  return CatalogueSlugs.create(prisma, 'PRODUCT', data, async (db, row) => {
    const product = await db.product.create({ data: row });
    await ProductSearchText.refresh(db, { productIds: [product.id] });
    return product;
  });
}

/** The rows name their ids: createMany returns none, and the search text is refreshed by id. */
export function insertProducts(
  prisma: Prisma.TransactionClient,
  data: (Prisma.ProductCreateManyInput & { id: string })[],
) {
  return CatalogueSlugs.createMany(prisma, 'PRODUCT', data, async (db, rows) => {
    const created = await db.product.createMany({ data: rows });
    await ProductSearchText.refresh(db, { productIds: rows.map((row) => row.id) });
    return created;
  });
}

export function insertCategory(prisma: Prisma.TransactionClient, data: Prisma.CategoryCreateArgs['data']) {
  return CatalogueSlugs.create(prisma, 'CATEGORY', data, (db, row) => db.category.create({ data: row }));
}

export function insertCategories(prisma: Prisma.TransactionClient, data: Prisma.CategoryCreateManyInput[]) {
  return CatalogueSlugs.createMany(prisma, 'CATEGORY', data, (db, rows) => db.category.createMany({ data: rows }));
}

export function insertSubCategory(prisma: Prisma.TransactionClient, data: Prisma.SubCategoryCreateArgs['data']) {
  return CatalogueSlugs.create(prisma, 'SUB_CATEGORY', data, (db, row) => db.subCategory.create({ data: row }));
}

export function insertSubCategories(prisma: Prisma.TransactionClient, data: Prisma.SubCategoryCreateManyInput[]) {
  return CatalogueSlugs.createMany(prisma, 'SUB_CATEGORY', data, (db, rows) =>
    db.subCategory.createMany({ data: rows }),
  );
}

export function insertBrand(prisma: Prisma.TransactionClient, data: Prisma.BrandCreateArgs['data']) {
  return CatalogueSlugs.create(prisma, 'BRAND', data, (db, row) => db.brand.create({ data: row }));
}

export function insertBrands(prisma: Prisma.TransactionClient, data: Prisma.BrandCreateManyInput[]) {
  return CatalogueSlugs.createMany(prisma, 'BRAND', data, (db, rows) => db.brand.createMany({ data: rows }));
}
