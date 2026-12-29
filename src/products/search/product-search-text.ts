import { Prisma } from '../../generated/prisma/client';
import { BUILD_DIALECT } from '../../prisma/dialects/build-dialect';
import { DatabaseDialect } from '../../prisma/dialects/database-dialect';
import { SearchTextChange, searchTextRefresh } from './mysql/search-text-sql';

export type { SearchTextChange };

type RawWrites = Pick<Prisma.TransactionClient, '$executeRaw'>;

/**
 * Keeps the text a product is found by in step with what it is built from: the name, the brand, category, sub-category
 * and tag names, the descriptions (ADR-0018 §6). Each write that changes one of them refreshes it on its own
 * transaction, after the change: product create and update, tag links, brand, category, sub-category and tag renames,
 * tag deletion, imports, seeds and test fixtures. Raw SQL writes to those columns must do the same.
 */
export interface ProductSearchTextPort {
  refresh(db: RawWrites, change: SearchTextChange): Promise<void>;
}

/** The product_search_vector triggers keep Product.searchVector on PostgreSQL. */
const postgresSearchText: ProductSearchTextPort = { refresh: () => Promise.resolve() };

/** MySQL may have no triggers (shared hosting), so the application rebuilds Product.searchText. */
const mysqlSearchText: ProductSearchTextPort = {
  async refresh(db, change) {
    const statement = searchTextRefresh(change);
    if (statement) await db.$executeRaw(statement);
  },
};

export function productSearchTextFor(dialect: DatabaseDialect): ProductSearchTextPort {
  return dialect === 'postgresql' ? postgresSearchText : mysqlSearchText;
}

export const ProductSearchText = productSearchTextFor(BUILD_DIALECT);
