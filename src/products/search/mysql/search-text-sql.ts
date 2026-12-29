import { Prisma } from '../../../generated/prisma/client';

// Product.searchText on MySQL (ADR-0018 §6, §8): what PostgreSQL's searchVector holds, as plain text for the InnoDB
// full-text index. Pure: the statement that rebuilds it from the rows it comes from.

/** Products whose search text a change touched: these products, or those of a brand, category, sub-category or tag. */
export type SearchTextChange =
  | { productIds: readonly string[] }
  | { brandId: string }
  | { categoryId: string }
  | { subcategoryId: string }
  | { tagId: string };

// The name; the brand, category, sub-category and tag names; the descriptions. Tags as a JSON array: GROUP_CONCAT
// stops at group_concat_max_len (1,024 bytes on MySQL), past which a strict-mode UPDATE fails.
const SEARCH_TEXT = Prisma.sql`CONCAT_WS(' ',
    p."name",
    (SELECT b."name" FROM "Brand" b WHERE b."id" = p."brandId"),
    (SELECT c."name" FROM "Category" c WHERE c."id" = p."categoryId"),
    (SELECT s."name" FROM "SubCategory" s WHERE s."id" = p."subcategoryId"),
    (SELECT JSON_ARRAYAGG(t."name") FROM "_ProductToTag" pt JOIN "Tag" t ON t."id" = pt."B" WHERE pt."A" = p."id"),
    p."shortDescription",
    p."description")`;

function changedProducts(change: SearchTextChange): Prisma.Sql | null {
  if ('productIds' in change) {
    return change.productIds.length ? Prisma.sql`p."id" IN (${Prisma.join([...change.productIds])})` : null;
  }
  if ('brandId' in change) return Prisma.sql`p."brandId" = ${change.brandId}`;
  if ('categoryId' in change) return Prisma.sql`p."categoryId" = ${change.categoryId}`;
  if ('subcategoryId' in change) return Prisma.sql`p."subcategoryId" = ${change.subcategoryId}`;
  return Prisma.sql`p."id" IN (SELECT pt."A" FROM "_ProductToTag" pt WHERE pt."B" = ${change.tagId})`;
}

/** One statement rebuilding the search text of the products the change touched; null when it touched none. */
export function searchTextRefresh(change: SearchTextChange): Prisma.Sql | null {
  const products = changedProducts(change);
  return products && Prisma.sql`UPDATE "Product" p SET p."searchText" = ${SEARCH_TEXT} WHERE ${products}`;
}
