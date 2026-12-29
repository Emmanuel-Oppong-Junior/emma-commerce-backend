import { Prisma } from '../../../generated/prisma/client';
import { SERVING_LOCATION_SQL } from '../../../inventory/locations/serving-locations';
import { AttributeFilter, ProductSearchFilters, ProductSortKey, SortDirection } from '../product-search.port';
import { SearchCursor, TextMatchMode } from '../postgres/search-cursor';
import {
  collectionPosition,
  containsPattern,
  FACET_ATTRIBUTES_LIMIT,
  FACET_VALUES_LIMIT,
  fuzzyWords,
  literalPattern,
  onSaleCondition,
  popularitySince,
  where,
} from '../postgres/product-search-sql';
import { booleanSearch } from './boolean-search';

// SQL of the MySQL/MariaDB search adapter (ADR-0018 §8), built from parameterised fragments over "Product" aliased p,
// for sessions with ANSI_QUOTES (driver-adapter.ts). Pure: no I/O. User text reaches MATCH ... AGAINST only as the
// boolean-mode query booleanSearch rebuilds from its words, and LIKE only as an escaped pattern, both bound.
// Each query answers one JSON document: MySQL has no ordered JSON aggregate, so listed rows carry their rank.

/** A product whose name holds one more of the search words ranks above any full-text relevance. */
export const NAME_WORD_WEIGHT = 1_000_000;
/** Staff search: a product with a variant of that exact code ranks above every name and text match. */
export const CODE_MATCH_WEIGHT = 1_000_000_000;

/** Relevance as the cursor keeps it: exact decimals, so a page compares its key back exactly. */
const relevance = (score: Prisma.Sql) => Prisma.sql`CAST(${score} AS DECIMAL(20,6))`;

/** Customers see only PUBLISHED products (P10-C.2: the status alone decides). */
const PUBLISHED_PRODUCT = Prisma.sql`p."status" = 'PUBLISHED'`;

/** p's name contains the LIKE pattern, ignoring case and accents (the name itself compares byte-wise). */
const nameLike = (pattern: string) => Prisma.sql`p."name" COLLATE utf8mb4_unicode_520_ci LIKE ${pattern}`;

const ones = (conditions: Prisma.Sql[]) =>
  conditions.length
    ? Prisma.join(
        conditions.map((condition) => Prisma.sql`(CASE WHEN ${condition} THEN 1 ELSE 0 END)`),
        ' + ',
      )
    : Prisma.sql`0`;

/**
 * Whether p matches the search text (the first of `texts`; the others are its synonym variants, full-text only), and
 * its relevance (higher is better) as DECIMAL(20,6). FTS: InnoDB full text over Product.searchText; products whose name
 * holds more of the words come first, then by InnoDB's relevance. FUZZY (when full text finds nothing): every word
 * must be in the name (LIKE, not typo-tolerant as PostgreSQL's trigrams); names where it starts a word come first.
 */
export function textMatch(texts: readonly string[], mode: TextMatchMode): { condition: Prisma.Sql; score: Prisma.Sql } {
  if (mode === 'FTS') {
    const search = booleanSearch(texts);
    if (search.query === null) return { condition: Prisma.sql`FALSE`, score: relevance(Prisma.sql`0`) };
    const fullText = Prisma.sql`MATCH(p."searchText") AGAINST(${search.query} IN BOOLEAN MODE)`;
    if (search.excludesOnly) return { condition: Prisma.sql`NOT (${fullText})`, score: relevance(Prisma.sql`0`) };
    const nameHits = ones(search.words.map((word) => nameLike(containsPattern(word))));
    return {
      condition: fullText,
      score: relevance(Prisma.sql`(${nameHits}) * ${NAME_WORD_WEIGHT} + LEAST(${fullText}, ${NAME_WORD_WEIGHT - 1})`),
    };
  }
  const words = fuzzyWords(texts[0]);
  const startsWord = (word: string) =>
    Prisma.sql`(${nameLike(`${literalPattern(word)}%`)} OR ${nameLike(`% ${literalPattern(word)}%`)})`;
  return {
    condition: Prisma.join(
      words.map((word) => nameLike(containsPattern(word))),
      ' AND ',
    ),
    score: relevance(ones(words.map(startsWord))),
  };
}

/** Units of the variant at level sl that are in lots expired by `now` (none for untracked variants). */
function expiredLotUnits(now: Date): Prisma.Sql {
  return Prisma.sql`COALESCE((
    SELECT SUM(ls."onHand") FROM "LotStock" ls JOIN "Lot" lt ON lt."id" = ls."lotId"
    WHERE lt."variantId" = sl."variantId" AND ls."locationId" = sl."locationId" AND lt."expiresAt" <= ${now}
  ), 0)`;
}

/** Variant v (aliased) can be bought now: its best serving location has unreserved, unexpired units. */
function variantSellable(now: Date): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM "StockLevel" sl JOIN "StockLocation" l ON l."id" = sl."locationId"
    WHERE sl."variantId" = v."id" AND ${SERVING_LOCATION_SQL}
      AND sl."onHand" - sl."reserved" - ${expiredLotUnits(now)} > 0)`;
}

const decimal = (value: Prisma.Decimal) => Prisma.sql`CAST(${value.toFixed(2)} AS DECIMAL(65,2))`;

function priceBounds(filters: ProductSearchFilters): Prisma.Sql[] {
  const bounds: Prisma.Sql[] = [];
  if (filters.priceMin) bounds.push(Prisma.sql`v."price" >= ${decimal(filters.priceMin)}`);
  if (filters.priceMax) bounds.push(Prisma.sql`v."price" <= ${decimal(filters.priceMax)}`);
  return bounds;
}

function activeVariantExists(conditions: Prisma.Sql[]): Prisma.Sql {
  return Prisma.sql`EXISTS (SELECT 1 FROM "Variant" v WHERE v."productId" = p."id" AND v."isActive" AND ${Prisma.join(
    conditions,
    ' AND ',
  )})`;
}

/** Price and stock conditions: with inStock true one variant must satisfy both. */
function variantConditions(filters: ProductSearchFilters, now: Date): Prisma.Sql[] {
  const bounds = priceBounds(filters);
  if (filters.inStock === true) return [activeVariantExists([...bounds, variantSellable(now)])];
  const conditions = bounds.length ? [activeVariantExists(bounds)] : [];
  if (filters.inStock === false) conditions.push(Prisma.sql`NOT ${activeVariantExists([variantSellable(now)])}`);
  return conditions;
}

function visibilityConditions(filters: ProductSearchFilters): Prisma.Sql[] {
  if (filters.visibility === 'PUBLIC') return [PUBLISHED_PRODUCT];
  return filters.status ? [Prisma.sql`p."status" = ${filters.status}`] : [];
}

const nameIs = (table: string, idColumn: string, name: string) =>
  Prisma.sql`EXISTS (SELECT 1 FROM ${Prisma.raw(`"${table}"`)} x WHERE x."id" = p.${Prisma.raw(`"${idColumn}"`)}
    AND LOWER(x."name") = LOWER(${name}))`;

function categoryConditions(filters: ProductSearchFilters): Prisma.Sql[] {
  const conditions: Prisma.Sql[] = [];
  if (filters.categoryId) conditions.push(Prisma.sql`p."categoryId" = ${filters.categoryId}`);
  if (filters.categoryName) conditions.push(nameIs('Category', 'categoryId', filters.categoryName));
  return conditions;
}

function brandConditions(filters: ProductSearchFilters): Prisma.Sql[] {
  const conditions: Prisma.Sql[] = [];
  if (filters.brandId) conditions.push(Prisma.sql`p."brandId" = ${filters.brandId}`);
  if (filters.brandName) conditions.push(nameIs('Brand', 'brandId', filters.brandName));
  return conditions;
}

/**
 * The filters no facet counts without: visibility, sub-category, tags, product type, creation date, collection, on
 * sale.
 */
function unfacetedConditions(filters: ProductSearchFilters, now: Date): Prisma.Sql[] {
  const conditions = visibilityConditions(filters);
  if (filters.subcategoryId) conditions.push(Prisma.sql`p."subcategoryId" = ${filters.subcategoryId}`);
  if (filters.subCategoryName) conditions.push(nameIs('SubCategory', 'subcategoryId', filters.subCategoryName));
  if (filters.tagId) {
    conditions.push(
      Prisma.sql`EXISTS (SELECT 1 FROM "_ProductToTag" pt WHERE pt."A" = p."id" AND pt."B" = ${filters.tagId})`,
    );
  }
  if (filters.tagName) {
    conditions.push(Prisma.sql`EXISTS (SELECT 1 FROM "_ProductToTag" pt JOIN "Tag" t ON t."id" = pt."B"
      WHERE pt."A" = p."id" AND LOWER(t."name") = LOWER(${filters.tagName}))`);
  }
  if (filters.productTypeId) conditions.push(Prisma.sql`p."productTypeId" = ${filters.productTypeId}`);
  if (filters.createdAfter) conditions.push(Prisma.sql`p."createdAt" >= ${filters.createdAfter}`);
  if (filters.collectionId) conditions.push(Prisma.sql`${collectionPosition(filters.collectionId)} IS NOT NULL`);
  if (filters.onSale !== undefined) {
    conditions.push(filters.onSale ? onSaleCondition(now) : Prisma.sql`NOT ${onSaleCondition(now)}`);
  }
  return conditions;
}

/** The JSON path of an attribute key (ATTRIBUTE_KEY_PATTERN: a-z, 0-9 and _), quoted so any key reads as a name. */
const attributePath = (key: string) => `$.${JSON.stringify(key)}`;

/** The text of a JSON document's attribute `key` (a key column or a bound key); NULL when it is not set. */
const attributeValue = (document: Prisma.Sql, path: Prisma.Sql) =>
  Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(${document}, ${path}))`;

/** The product's own attribute, or an active variant's option value, is one of the values (ignoring case). */
function attributeCondition(filter: AttributeFilter): Prisma.Sql {
  const path = Prisma.sql`${attributePath(filter.key)}`;
  const values = Prisma.join(filter.values.map((value) => Prisma.sql`LOWER(${value})`));
  return Prisma.sql`(LOWER(${attributeValue(Prisma.sql`p."attributes"`, path)}) IN (${values})
    OR EXISTS (SELECT 1 FROM "Variant" v WHERE v."productId" = p."id" AND v."isActive"
      AND LOWER(${attributeValue(Prisma.sql`v."optionValues"`, path)}) IN (${values})))`;
}

/** Every filter except the search text, each its own condition, so no filter can replace another. */
export function filterConditions(filters: ProductSearchFilters, now: Date): Prisma.Sql[] {
  return [
    ...unfacetedConditions(filters, now),
    ...categoryConditions(filters),
    ...brandConditions(filters),
    ...variantConditions(filters, now),
    ...(filters.attributes ?? []).map(attributeCondition),
  ];
}

const and = (conditions: Prisma.Sql[]) => (conditions.length ? Prisma.join(conditions, ' AND ') : Prisma.sql`TRUE`);

/** Up to FACET_VALUES_LIMIT rows of `table` joined to base on `column`, counted, as JSON [{id, name, count, rank}]. */
function countedFacet(table: string, column: string, conditions: Prisma.Sql[]): Prisma.Sql {
  return Prisma.sql`COALESCE((
    SELECT JSON_ARRAYAGG(JSON_OBJECT('id', x."id", 'name', x."name", 'count', x."count", 'rank', x."rank"))
    FROM (SELECT t."id", t."name", COUNT(*) AS "count",
                 ROW_NUMBER() OVER (ORDER BY COUNT(*) DESC, t."name", t."id") AS "rank"
          FROM base b JOIN ${Prisma.raw(`"${table}"`)} t ON t."id" = b.${Prisma.raw(`"${column}"`)}
          WHERE ${and(conditions)}
          GROUP BY t."id", t."name" ORDER BY "rank" LIMIT ${FACET_VALUES_LIMIT}) x
  ), JSON_ARRAY())`;
}

/**
 * Every facet of the filters in one statement, as JSON. `base` holds the products matching the filters no facet
 * ignores (and the text match), with one flag per faceted filter; each facet then counts the rows whose flags hold
 * except its own, so the other choices of that facet stay visible. As the PostgreSQL facetQuery, without LATERAL
 * (MariaDB has none) and with the attribute values as one flat ranked list (MariaDB refuses a JSON aggregate inside
 * another over these CTEs): {key, label, position, value, count, rank} per value, the first FACET_ATTRIBUTES_LIMIT
 * keys by position. Whether a product can be bought is worked out once per product (twice with both price bounds and
 * inStock), not once per stock flag: MySQL evaluates each such subquery for every row.
 */
export function facetQuery(filters: ProductSearchFilters, now: Date, textCondition?: Prisma.Sql): Prisma.Sql {
  const bounds = priceBounds(filters);
  const sellable = variantSellable(now);
  const attributes = filters.attributes ?? [];
  const sellableAtAnyPrice = bounds.length > 0 && filters.inStock !== undefined;
  const flags = {
    brand: Prisma.sql`b."f_brand"`,
    category: Prisma.sql`b."f_category"`,
    price: Prisma.sql`b."f_price"`,
    /** A variant within the price bounds can be bought. */
    sellable: Prisma.sql`b."f_sellable"`,
    /** A variant at any price can be bought. */
    sellableAtAnyPrice: sellableAtAnyPrice ? Prisma.sql`b."f_sellable_any"` : Prisma.sql`b."f_sellable"`,
    attributes: attributes.map((_, i) => Prisma.raw(`b."f_a${i}"`)),
  };
  const allAttributes = flags.attributes;
  const stock =
    filters.inStock === undefined
      ? []
      : [filters.inStock ? flags.sellable : Prisma.sql`NOT ${flags.sellableAtAnyPrice}`];
  // The price facet keeps inStock (any price) but drops the bounds; its variants are the sellable ones with inStock.
  const stockAtAnyPrice =
    filters.inStock === undefined
      ? []
      : [filters.inStock ? flags.sellableAtAnyPrice : Prisma.sql`NOT ${flags.sellableAtAnyPrice}`];
  const priceVariants = filters.inStock === true ? Prisma.sql`AND ${sellable}` : Prisma.empty;
  // An attribute's values count with every flag but that attribute's own.
  const valueFlags = and([
    flags.brand,
    flags.category,
    flags.price,
    ...stock,
    ...attributes.map((filter, i) => Prisma.sql`(d."key" = ${filter.key} OR ${flags.attributes[i]})`),
  ]);
  const definitionPath = Prisma.sql`CONCAT('$."', d."key", '"')`;

  return Prisma.sql`
    WITH base AS (
      SELECT p."id", p."brandId", p."categoryId", p."productTypeId", p."attributes",
             (${and(brandConditions(filters))}) AS "f_brand",
             (${and(categoryConditions(filters))}) AS "f_category",
             (${bounds.length ? activeVariantExists(bounds) : Prisma.sql`TRUE`}) AS "f_price",
             (${activeVariantExists([...bounds, sellable])}) AS "f_sellable"
             ${sellableAtAnyPrice ? Prisma.sql`, (${activeVariantExists([sellable])}) AS "f_sellable_any"` : Prisma.empty}
             ${attributes.length ? Prisma.sql`, ${Prisma.join(attributes.map((filter, i) => Prisma.sql`(${attributeCondition(filter)}) AS ${Prisma.raw(`"f_a${i}"`)}`))}` : Prisma.empty}
      FROM "Product" p ${where([...unfacetedConditions(filters, now), ...(textCondition ? [textCondition] : [])])}
    ),
    attribute_values AS (
      -- Spellings differing in case are one value, shown in its byte-wise first spelling ("Cotton" over "cotton").
      SELECT kv."key", MIN(kv."value" COLLATE utf8mb4_bin) AS "value", COUNT(DISTINCT kv."id") AS "count",
             MIN(kv."position") AS "position", MIN(kv."label") AS "label"
      FROM (
        SELECT b."id", d."key", d."label", d."position",
               ${attributeValue(Prisma.sql`b."attributes"`, definitionPath)} AS "value"
        FROM base b JOIN "AttributeDefinition" d ON d."productTypeId" = b."productTypeId"
        WHERE d."isFilterable" AND NOT d."isVariantAxis" AND ${valueFlags}
        UNION
        SELECT b."id", d."key", d."label", d."position", ${attributeValue(Prisma.sql`v."optionValues"`, definitionPath)}
        FROM base b JOIN "AttributeDefinition" d ON d."productTypeId" = b."productTypeId"
          JOIN "Variant" v ON v."productId" = b."id" AND v."isActive"
        WHERE d."isFilterable" AND d."isVariantAxis" AND ${valueFlags}
      ) kv
      WHERE kv."value" IS NOT NULL
      GROUP BY kv."key", LOWER(kv."value")
    ),
    keyed_values AS (
      SELECT v."key", v."value", v."count",
             MIN(v."position") OVER (PARTITION BY v."key") AS "keyPosition",
             MIN(v."label") OVER (PARTITION BY v."key") AS "keyLabel",
             ROW_NUMBER() OVER (PARTITION BY v."key" ORDER BY v."count" DESC, v."value") AS "rank"
      FROM attribute_values v
    ),
    ranked_values AS (
      SELECT k."key", k."value", k."count", k."keyPosition", k."keyLabel", k."rank",
             DENSE_RANK() OVER (ORDER BY k."keyPosition", k."key") AS "keyRank"
      FROM keyed_values k
    )
    SELECT JSON_OBJECT(
      'totalCount', (SELECT COUNT(*) FROM base b
                     WHERE ${and([flags.brand, flags.category, flags.price, ...stock, ...allAttributes])}),
      'inStockCount', (SELECT COUNT(*) FROM base b
                       WHERE ${and([flags.brand, flags.category, flags.price, flags.sellable, ...allAttributes])}),
      'price', (SELECT JSON_OBJECT('min', CAST(MIN(v."price") AS CHAR), 'max', CAST(MAX(v."price") AS CHAR))
                FROM base b
                JOIN "Variant" v ON v."productId" = b."id" AND v."isActive" AND v."price" IS NOT NULL ${priceVariants}
                WHERE ${and([flags.brand, flags.category, ...stockAtAnyPrice, ...allAttributes])}),
      'brands', ${countedFacet('Brand', 'brandId', [flags.category, flags.price, ...stock, ...allAttributes])},
      'categories', ${countedFacet('Category', 'categoryId', [flags.brand, flags.price, ...stock, ...allAttributes])},
      'attributes', COALESCE((
        SELECT JSON_ARRAYAGG(JSON_OBJECT('key', r."key", 'label', r."keyLabel", 'position', r."keyPosition",
                                         'value', r."value", 'count', r."count", 'rank', r."rank"))
        FROM ranked_values r WHERE r."keyRank" <= ${FACET_ATTRIBUTES_LIMIT} AND r."rank" <= ${FACET_VALUES_LIMIT}
      ), JSON_ARRAY())
    ) AS "facets"`;
}

/** The lowest price of p's active variants that satisfy the price bounds (and are sellable with inStock true). */
function lowestMatchingPrice(filters: ProductSearchFilters, now: Date): Prisma.Sql {
  const conditions = [...priceBounds(filters), ...(filters.inStock === true ? [variantSellable(now)] : [])];
  const extra = conditions.length ? Prisma.sql`AND ${Prisma.join(conditions, ' AND ')}` : Prisma.empty;
  return Prisma.sql`(SELECT MIN(v."price") FROM "Variant" v WHERE v."productId" = p."id" AND v."isActive" ${extra})`;
}

/** Units of p sold in the POPULARITY window net of units refunded in it, from the daily variant rollups. */
function unitsSold(now: Date): Prisma.Sql {
  return Prisma.sql`(SELECT COALESCE(SUM(a."unitsSold" - a."unitsRefunded"), 0) FROM "AnalyticsDailyVariant" a
    WHERE a."productId" = p."id" AND a."day" >= CAST(${popularitySince(now)} AS DATE))`;
}

/**
 * The sort key of p as SQL; the relevance needs the text match, the position the collection, the price the filters
 * and the popularity the time.
 */
export function sortKey(
  key: ProductSortKey,
  score: Prisma.Sql | undefined,
  collectionId?: string,
  context?: { filters: ProductSearchFilters; now: Date },
): Prisma.Sql {
  if (key === 'RELEVANCE') {
    if (!score) throw new Error('RELEVANCE sort needs a text match');
    return score;
  }
  if (key === 'POSITION') {
    if (!collectionId) throw new Error('POSITION sort needs a collection');
    return collectionPosition(collectionId);
  }
  if (key === 'PRICE' || key === 'POPULARITY') {
    if (!context) throw new Error(`${key} sort needs the filters and the time`);
    return key === 'PRICE' ? lowestMatchingPrice(context.filters, context.now) : unitsSold(context.now);
  }
  if (key === 'RATING') return Prisma.sql`p."ratingAverage"`;
  if (key === 'NAME') return Prisma.sql`p."name"`;
  return key === 'CREATED_AT' ? Prisma.sql`p."createdAt"` : Prisma.sql`p."updatedAt"`;
}

const isTimestamp = (sort: ProductSortKey) => sort === 'CREATED_AT' || sort === 'UPDATED_AT';

/** The key as the cursor keeps it: a timestamp as ISO text (search-cursor.ts), anything else as MySQL gives it. */
function keyInCursor(sort: ProductSortKey, key: Prisma.Sql): Prisma.Sql {
  return isTimestamp(sort) ? Prisma.sql`DATE_FORMAT(${key}, '%Y-%m-%dT%H:%i:%s.%f')` : key;
}

/** The cursor's key typed as the sort key, so the comparison is exact. */
function cursorKey(cursor: SearchCursor): Prisma.Sql {
  if (cursor.sort === 'NAME') return Prisma.sql`${cursor.key}`;
  if (cursor.sort === 'POSITION' || cursor.sort === 'POPULARITY') return Prisma.sql`CAST(${cursor.key} AS SIGNED)`;
  if (isTimestamp(cursor.sort)) return Prisma.sql`CAST(${cursor.key} AS DATETIME(3))`;
  // Relevance, price and rating: decimals the cursor holds as JSON numbers of at most 15 digits, exact as text.
  return Prisma.sql`CAST(${String(cursor.key)} AS DECIMAL(65,6))`;
}

/**
 * Rows after the cursor in the order key `direction`, id ascending. A key that may be NULL sorts NULLs last: after a
 * non-NULL key every NULL row still follows; after a NULL key only NULL rows with a greater id.
 */
function afterCursor(cursor: SearchCursor | undefined, direction: SortDirection, nullable: boolean): Prisma.Sql {
  if (!cursor) return Prisma.empty;
  if (nullable && cursor.key === null) return Prisma.sql`WHERE (m."k" IS NULL AND m."id" > ${cursor.id})`;
  const key = cursorKey(cursor);
  const beyond = direction === 'DESC' ? Prisma.sql`m."k" < ${key}` : Prisma.sql`m."k" > ${key}`;
  const nulls = nullable ? Prisma.sql` OR m."k" IS NULL` : Prisma.empty;
  return Prisma.sql`WHERE (${beyond} OR (m."k" = ${key} AND m."id" > ${cursor.id})${nulls})`;
}

/**
 * One statement for a page, as JSON {total, rows: [{id, k, n}]}: the number of matches (ignoring the cursor) and up to
 * `limit` rows after the cursor, n their place in the order by the key then id, so ties never repeat or skip a row
 * between pages. With `nullable`, rows without a key come last in either direction (MySQL has no NULLS LAST).
 */
export function pageQuery(args: {
  conditions: Prisma.Sql[];
  key: Prisma.Sql;
  sort: ProductSortKey;
  direction: SortDirection;
  nullable?: boolean;
  cursor?: SearchCursor;
  limit: number;
}): Prisma.Sql {
  const nullable = args.nullable ?? false;
  const direction = Prisma.raw(args.direction === 'DESC' ? 'DESC' : 'ASC');
  const order = nullable
    ? Prisma.sql`(m."k" IS NULL), m."k" ${direction}, m."id"`
    : Prisma.sql`m."k" ${direction}, m."id"`;
  return Prisma.sql`
    WITH matched AS (SELECT p."id", ${args.key} AS "k" FROM "Product" p ${where(args.conditions)})
    SELECT JSON_OBJECT(
      'total', (SELECT COUNT(*) FROM matched),
      'rows', COALESCE((
        SELECT JSON_ARRAYAGG(JSON_OBJECT('id', page."id", 'k', ${keyInCursor(args.sort, Prisma.sql`page."k"`)}, 'n', page."n"))
        FROM (SELECT m."id", m."k", ROW_NUMBER() OVER (ORDER BY ${order}) AS "n"
              FROM matched m ${afterCursor(args.cursor, args.direction, nullable)}
              ORDER BY ${order} LIMIT ${args.limit}) page
      ), JSON_ARRAY())
    ) AS "page"`;
}

/**
 * Staff search (P11-C.1): p has a variant whose SKU is the text (the SKU column ignores case on MySQL) or whose barcode
 * is the text.
 */
export function codeMatch(text: string): Prisma.Sql {
  return Prisma.sql`p."id" IN (SELECT v."productId" FROM "Variant" v
    WHERE v."sku" LIKE ${literalPattern(text)} OR v."barcode" = ${text})`;
}

/** A text match that also takes products by variant code, those first. */
export function withCodeMatch(
  match: { condition: Prisma.Sql; score: Prisma.Sql },
  text: string,
): { condition: Prisma.Sql; score: Prisma.Sql } {
  const code = codeMatch(text);
  return {
    condition: Prisma.sql`(${match.condition} OR ${code})`,
    score: relevance(Prisma.sql`(CASE WHEN ${code} THEN ${CODE_MATCH_WEIGHT} ELSE 0 END) + ${match.score}`),
  };
}

/**
 * Autocomplete in one statement, as JSON {products, brands, categories}: names holding every word of the prefix (LIKE,
 * ignoring case and accents; PostgreSQL also allows typos). Names starting with the prefix come first, then those
 * containing it, then by name and id. Brands and categories only when they have a published product.
 */
export function suggestionQuery(prefix: string, limit: number): Prisma.Sql {
  const words = fuzzyWords(prefix);
  const like = (pattern: string) => Prisma.sql`x."name" COLLATE utf8mb4_unicode_520_ci LIKE ${pattern}`;
  const suggestions = (table: string, extra: Prisma.Sql) => Prisma.sql`COALESCE((
      SELECT JSON_ARRAYAGG(JSON_OBJECT('id', s."id", 'name', s."name", 'rank', s."rank"))
      FROM (
        SELECT x."id", x."name", ROW_NUMBER() OVER (
                 ORDER BY (${like(`${literalPattern(prefix)}%`)}) DESC, (${like(containsPattern(prefix))}) DESC,
                          x."name", x."id"
               ) AS "rank"
        FROM ${Prisma.raw(`"${table}"`)} x
        WHERE ${Prisma.join(
          words.map((word) => like(containsPattern(word))),
          ' AND ',
        )} AND ${extra}
        ORDER BY "rank" LIMIT ${limit}
      ) s
    ), JSON_ARRAY())`;
  const hasPublished = (column: string) =>
    Prisma.sql`EXISTS (SELECT 1 FROM "Product" p WHERE p.${Prisma.raw(`"${column}"`)} = x."id" AND ${PUBLISHED_PRODUCT})`;
  return Prisma.sql`SELECT JSON_OBJECT(
    'products', ${suggestions('Product', Prisma.sql`x."status" = 'PUBLISHED'`)},
    'brands', ${suggestions('Brand', hasPublished('brandId'))},
    'categories', ${suggestions('Category', hasPublished('categoryId'))}
  ) AS "suggestions"`;
}

/** A row when some product matches. */
export function existsQuery(conditions: Prisma.Sql[]): Prisma.Sql {
  return Prisma.sql`SELECT 1 AS "found" FROM "Product" p ${where(conditions)} LIMIT 1`;
}
