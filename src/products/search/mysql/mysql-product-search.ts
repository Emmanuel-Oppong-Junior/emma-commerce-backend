import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  AttributeFacet,
  FacetCount,
  ProductFacets,
  ProductSearch,
  ProductSearchFilters,
  ProductSearchPage,
  ProductSearchRequest,
  SearchSuggestions,
  Suggestion,
} from '../product-search.port';
import { decodeCursor, encodeCursor, SearchCursor, TextMatchMode } from '../postgres/search-cursor';
import {
  existsQuery,
  facetQuery,
  filterConditions,
  pageQuery,
  sortKey,
  suggestionQuery,
  textMatch,
  withCodeMatch,
} from './product-search-sql';
import { sortKeyMayBeNull } from '../postgres/product-search-sql';
import { SearchSynonymsRepository } from '../synonyms/search-synonyms.repository';
import { expandSearchText } from '../synonyms/synonym-rules';
import { badRequest } from '../../../commons/refusals';

type Ranked<T> = T & { rank: number };

/** One value of an attribute facet: its rank among the key's values, the key's position among the keys. */
interface AttributeValueRow {
  key: string;
  label: string;
  position: number;
  value: string;
  count: number;
  rank: number;
}

interface FacetDocument {
  totalCount: number;
  inStockCount: number;
  price: { min: string | null; max: string | null } | null;
  brands: Ranked<FacetCount>[];
  categories: Ranked<FacetCount>[];
  attributes: AttributeValueRow[];
}

interface PageDocument {
  total: number;
  rows: { id: string; k: number | string | null; n: number }[];
}

type SuggestionDocument = Record<keyof SearchSuggestions, Ranked<Suggestion>[]>;

/** How the search text matches: its synonym variants (original first) and the mode. */
interface TextSearch {
  texts: string[];
  mode: TextMatchMode;
}

const byRank = <T extends { rank: number }>(rows: T[]) => [...rows].sort((a, b) => a.rank - b.rank);
const counts = (rows: Ranked<FacetCount>[]) => byRank(rows).map(({ id, name, count }) => ({ id, name, count }));
const suggestions = (rows: Ranked<Suggestion>[]) => byRank(rows).map(({ id, name }) => ({ id, name }));
// Attribute keys are a-z, 0-9 and _: code-point order is the database's.
const byKey = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The flat value rows as facets: keys by position then key, each key's values by rank. */
function attributeFacets(rows: AttributeValueRow[]): AttributeFacet[] {
  const facets = new Map<string, AttributeFacet>();
  const ordered = [...rows].sort((a, b) => a.position - b.position || byKey(a.key, b.key) || a.rank - b.rank);
  for (const row of ordered) {
    const facet = facets.get(row.key) ?? { key: row.key, label: row.label, values: [] };
    facet.values.push({ value: row.value, count: row.count });
    facets.set(row.key, facet);
  }
  return [...facets.values()];
}

/**
 * ADR-0018 §8's MySQL/MariaDB adapter: InnoDB full text over Product.searchText (kept by ProductSearchText), names
 * matched with LIKE as the fallback. Same contract as PostgresProductSearch; the differences are the full-text engine's
 * (words under three characters and stopwords are not indexed, ranking) and no typo tolerance.
 */
@Injectable()
export class MysqlProductSearch extends ProductSearch {
  constructor(
    private readonly prisma: PrismaService,
    private readonly synonyms: SearchSynonymsRepository,
  ) {
    super();
  }

  async search(request: ProductSearchRequest): Promise<ProductSearchPage> {
    const { filters, sort, first } = request;
    const cursor = request.after ? this.cursor(request) : undefined;
    const now = new Date();
    const conditions = filterConditions(filters, now);
    const text = await this.textSearch(filters, conditions, cursor?.mode);
    const match = text ? this.match(filters, text) : undefined;
    if (match) conditions.push(match.condition);
    const page = await this.document<PageDocument>(
      pageQuery({
        conditions,
        key: sortKey(sort.key, match?.score, filters.collectionId, { filters, now }),
        sort: sort.key,
        direction: sort.direction,
        nullable: sortKeyMayBeNull(sort.key),
        cursor,
        limit: first + 1,
      }),
    );
    const rows = [...page.rows].sort((a, b) => a.n - b.n).slice(0, first);
    return {
      items: rows.map((row) => ({
        id: row.id,
        cursor: encodeCursor({ sort: sort.key, direction: sort.direction, mode: text?.mode, key: row.k, id: row.id }),
      })),
      hasNextPage: page.rows.length > first,
      totalCount: page.total,
    };
  }

  async facets(filters: ProductSearchFilters): Promise<ProductFacets> {
    const now = new Date();
    const text = await this.textSearch(filters, filterConditions(filters, now));
    const condition = text ? this.match(filters, text).condition : undefined;
    const facets = await this.document<FacetDocument>(facetQuery(filters, now, condition));
    return {
      totalCount: facets.totalCount,
      inStockCount: facets.inStockCount,
      price:
        facets.price?.min && facets.price.max
          ? { min: new Prisma.Decimal(facets.price.min), max: new Prisma.Decimal(facets.price.max) }
          : null,
      brands: counts(facets.brands),
      categories: counts(facets.categories),
      attributes: attributeFacets(facets.attributes),
    };
  }

  async suggest(prefix: string, limit: number): Promise<SearchSuggestions> {
    const found = await this.document<SuggestionDocument>(suggestionQuery(prefix, limit));
    return {
      products: suggestions(found.products),
      brands: suggestions(found.brands),
      categories: suggestions(found.categories),
    };
  }

  private cursor({ after, sort }: ProductSearchRequest): SearchCursor {
    const cursor = decodeCursor(after!, sort.key, sort.direction);
    if (!cursor) {
      throw badRequest('INVALID_CURSOR', `Invalid cursor "${after}" for this sort; start from the first page`);
    }
    return cursor;
  }

  /**
   * The text expanded with the synonyms, and the mode: the cursor's when paging on, else full-text when it finds
   * anything under the filters, otherwise names containing the words.
   */
  private async textSearch(
    filters: ProductSearchFilters,
    conditions: Prisma.Sql[],
    cursorMode?: TextMatchMode,
  ): Promise<TextSearch | undefined> {
    if (!filters.text) return undefined;
    const texts = expandSearchText(filters.text, await this.synonyms.findAll());
    if (cursorMode) return { texts, mode: cursorMode };
    const found = await this.prisma.$queryRaw<{ found: unknown }[]>(
      existsQuery([...conditions, this.match(filters, { texts, mode: 'FTS' }).condition]),
    );
    return { texts, mode: found.length > 0 ? 'FTS' : 'FUZZY' };
  }

  /** Staff searches also find products by a variant's exact SKU (ignoring case) or barcode (P11-C.1). */
  private match(filters: ProductSearchFilters, text: TextSearch) {
    const match = textMatch(text.texts, text.mode);
    return filters.visibility === 'ADMIN' ? withCodeMatch(match, filters.text!) : match;
  }

  /** The one JSON column a query answers: MariaDB returns JSON as text, MySQL as JSON. */
  private async document<T>(query: Prisma.Sql): Promise<T> {
    const [row] = await this.prisma.$queryRaw<Record<string, unknown>[]>(query);
    const [value] = Object.values(row);
    return (typeof value === 'string' ? JSON.parse(value) : value) as T;
  }
}
