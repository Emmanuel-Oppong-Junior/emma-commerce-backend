import { Decimal } from '@prisma/client/runtime/client';
import { Prisma } from '../../../generated/prisma/client';
import { ProductSearchFilters } from '../product-search.port';
import { FACET_ATTRIBUTES_LIMIT, FACET_VALUES_LIMIT } from '../postgres/product-search-sql';
import {
  CODE_MATCH_WEIGHT,
  codeMatch,
  existsQuery,
  facetQuery,
  filterConditions,
  NAME_WORD_WEIGHT,
  pageQuery,
  sortKey,
  suggestionQuery,
  textMatch,
  withCodeMatch,
} from './product-search-sql';

const NOW = new Date('2026-11-24T12:00:00Z');
const flat = (sql: Prisma.Sql) => sql.sql.replace(/\s+/g, ' ');
const all = (conditions: Prisma.Sql[]) => Prisma.join(conditions, ' AND ');
// What PostgreSQL alone accepts: casts, ILIKE, NULLS LAST, LATERAL, its JSON and trigram functions, FILTER.
const POSTGRES_ONLY =
  /::|ILIKE|NULLS (LAST|FIRST)|LATERAL|json_agg|json_build_object|->>|<%|word_similarity|websearch_to_tsquery|FILTER \(|COLLATE "C"/i;

describe('MySQL product search SQL', () => {
  describe('filterConditions', () => {
    it('limits a public search to PUBLISHED products and ignores the status filter', () => {
      const conditions = filterConditions({ visibility: 'PUBLIC', status: 'DRAFT' }, NOW);
      expect(conditions.map(flat)).toEqual([`p."status" = 'PUBLISHED'`]);
    });

    it('lets staff narrow by status, bound without a cast, or see everything', () => {
      expect(filterConditions({ visibility: 'ADMIN' }, NOW)).toEqual([]);
      const conditions = filterConditions({ visibility: 'ADMIN', status: 'ARCHIVED' }, NOW);
      expect(conditions.map(flat)).toEqual([`p."status" = ?`]);
      expect(all(conditions).values).toEqual(['ARCHIVED']);
    });

    it('adds each filter as its own condition with its value bound, so combined filters never overwrite', () => {
      const filters: ProductSearchFilters = {
        visibility: 'PUBLIC',
        categoryId: 'cat',
        categoryName: 'Food',
        subcategoryId: 'sub',
        subCategoryName: 'Sauces',
        brandId: 'brand',
        brandName: 'Acme',
        tagId: 'tag',
        tagName: 'hot',
        productTypeId: 'type',
        createdAfter: NOW,
        collectionId: 'col1',
        onSale: true,
      };
      const conditions = filterConditions(filters, NOW);
      expect(conditions).toHaveLength(13);
      const sql = flat(all(conditions));
      expect(sql).toContain('FROM "SubCategory" x WHERE x."id" = p."subcategoryId" AND LOWER(x."name") = LOWER(?)');
      expect(sql).toContain('LOWER(t."name") = LOWER(?)');
      expect(sql).toContain('FROM "CollectionProduct" cp WHERE cp."collectionId" = ?');
      expect(sql).toContain('EXISTS (SELECT 1 FROM "Promotion" pr');
      expect(sql).not.toMatch(POSTGRES_ONLY);
    });

    it('puts both price bounds on the same active variant, compared as exact decimals', () => {
      const [condition, ...rest] = filterConditions(
        { visibility: 'ADMIN', priceMin: new Decimal(10), priceMax: new Decimal('49.5') },
        NOW,
      );
      expect(rest).toEqual([]);
      expect(flat(condition)).toBe(
        'EXISTS (SELECT 1 FROM "Variant" v WHERE v."productId" = p."id" AND v."isActive" AND ' +
          'v."price" >= CAST(? AS DECIMAL(65,2)) AND v."price" <= CAST(? AS DECIMAL(65,2)))',
      );
      expect(condition.values).toEqual(['10.00', '49.50']);
    });

    it('with inStock true, asks one variant to be in the price range and sellable, expired lots left out', () => {
      const conditions = filterConditions({ visibility: 'ADMIN', priceMax: new Decimal(50), inStock: true }, NOW);
      expect(conditions).toHaveLength(1);
      const sql = flat(conditions[0]);
      expect(sql).toMatch(
        /^EXISTS \(SELECT 1 FROM "Variant" v .* v."price" <= CAST\(\? AS DECIMAL\(65,2\)\) AND EXISTS/,
      );
      expect(sql).toContain('sl."onHand" - sl."reserved" - COALESCE(');
      expect(sql).toContain('lt."expiresAt" <= ?');
      expect(sql).toContain('l."isActive"');
      expect(conditions[0].values).toContain(NOW);
      expect(sql).not.toMatch(POSTGRES_ONLY);
    });

    it('with inStock false, keeps the price range and excludes products with a sellable variant', () => {
      const conditions = filterConditions({ visibility: 'ADMIN', priceMin: new Decimal(5), inStock: false }, NOW);
      expect(conditions).toHaveLength(2);
      expect(flat(conditions[1])).toMatch(/^NOT EXISTS \(SELECT 1 FROM "Variant" v/);
    });

    it('reads an attribute of the product or of an active variant by a bound JSON path, ignoring case', () => {
      const [condition] = filterConditions(
        { visibility: 'ADMIN', attributes: [{ key: 'colour', values: ['Red', 'Blue'] }] },
        NOW,
      );
      expect(flat(condition)).toBe(
        '(LOWER(JSON_UNQUOTE(JSON_EXTRACT(p."attributes", ?))) IN (LOWER(?),LOWER(?)) OR EXISTS (SELECT 1 FROM ' +
          '"Variant" v WHERE v."productId" = p."id" AND v."isActive" AND ' +
          'LOWER(JSON_UNQUOTE(JSON_EXTRACT(v."optionValues", ?))) IN (LOWER(?),LOWER(?))))',
      );
      expect(condition.values).toEqual(['$."colour"', 'Red', 'Blue', '$."colour"', 'Red', 'Blue']);
    });
  });

  describe('text match', () => {
    it('hands MATCH ... AGAINST the boolean-mode query rebuilt from the words, bound', () => {
      const { condition, score } = textMatch(["men's shoes' : & | ! ( ) < * \\"], 'FTS');
      expect(flat(condition)).toBe('MATCH(p."searchText") AGAINST(? IN BOOLEAN MODE)');
      expect(condition.values).toEqual(['+"men s" +shoes']);
      expect(flat(score)).toBe(
        'CAST(((CASE WHEN p."name" COLLATE utf8mb4_unicode_520_ci LIKE ? THEN 1 ELSE 0 END) + ' +
          '(CASE WHEN p."name" COLLATE utf8mb4_unicode_520_ci LIKE ? THEN 1 ELSE 0 END)) * ? + ' +
          'LEAST(MATCH(p."searchText") AGAINST(? IN BOOLEAN MODE), ?) AS DECIMAL(20,6))',
      );
      expect(score.values).toEqual(['%men%', '%shoes%', NAME_WORD_WEIGHT, '+"men s" +shoes', NAME_WORD_WEIGHT - 1]);
    });

    it('matches any synonym variant of the text', () => {
      const { condition } = textMatch(['phone case', 'mobile case'], 'FTS');
      expect(condition.values).toEqual(['(+phone +case) (+mobile +case)']);
    });

    it('turns a text that only excludes into the products without those words', () => {
      const { condition, score } = textMatch(['-case'], 'FTS');
      expect(flat(condition)).toBe('NOT (MATCH(p."searchText") AGAINST(? IN BOOLEAN MODE))');
      expect(condition.values).toEqual(['case']);
      expect(flat(score)).toBe('CAST(0 AS DECIMAL(20,6))');
    });

    it('matches nothing in full text when the text names nothing to look for', () => {
      expect(flat(textMatch(['or'], 'FTS').condition)).toBe('FALSE');
    });

    it('fuzzy: every word of two characters or more must be in the name; those starting a word rank first', () => {
      const { condition, score } = textMatch(['Samsnug  Galxy samsnug', 'mobile'], 'FUZZY');
      expect(flat(condition)).toBe(
        'p."name" COLLATE utf8mb4_unicode_520_ci LIKE ? AND p."name" COLLATE utf8mb4_unicode_520_ci LIKE ?',
      );
      expect(condition.values).toEqual(['%samsnug%', '%galxy%']);
      expect(flat(score)).toMatch(/^CAST\(\(CASE WHEN \(p."name" COLLATE utf8mb4_unicode_520_ci LIKE \? OR /);
      expect(score.values).toEqual(['samsnug%', '% samsnug%', 'galxy%', '% galxy%']);
    });

    it('fuzzy: a text without such words is matched whole, its LIKE wildcards literal', () => {
      expect(textMatch(['a%'], 'FUZZY').condition.values).toEqual(['%a\\%%']);
    });
  });

  describe('codeMatch (P11-C.1)', () => {
    it('matches a variant SKU (a case-insensitive column) with wildcards literal, or a barcode exactly', () => {
      const query = codeMatch('EE_50%');
      expect(flat(query)).toBe(
        'p."id" IN (SELECT v."productId" FROM "Variant" v WHERE v."sku" LIKE ? OR v."barcode" = ?)',
      );
      expect(query.values).toEqual(['EE\\_50\\%', 'EE_50%']);
    });

    it('adds code matches to a text match and ranks them above every name and text match', () => {
      const match = withCodeMatch(textMatch(['cable'], 'FTS'), 'cable');
      expect(flat(match.condition)).toMatch(/^\(MATCH\(p\."searchText"\) .* OR p\."id" IN \(SELECT/);
      expect(flat(match.score)).toMatch(/^CAST\(\(CASE WHEN p."id" IN .* THEN \? ELSE 0 END\) \+ CAST\(/);
      expect(match.score.values).toContain(CODE_MATCH_WEIGHT);
      expect(CODE_MATCH_WEIGHT).toBeGreaterThan(8 * NAME_WORD_WEIGHT + NAME_WORD_WEIGHT);
    });
  });

  describe('facetQuery', () => {
    const filters: ProductSearchFilters = {
      visibility: 'PUBLIC',
      brandName: 'Acme',
      categoryId: 'cat',
      priceMax: new Decimal(50),
      inStock: true,
      tagName: 'hot',
      attributes: [{ key: 'colour', values: ['Red'] }],
    };

    it('applies only the unfaceted filters and the text to base, the others as flags', () => {
      const sql = flat(facetQuery(filters, NOW, Prisma.sql`MATCH(p."searchText") AGAINST(${'+x'} IN BOOLEAN MODE)`));
      const baseWhere = sql.slice(sql.indexOf('FROM "Product" p WHERE'), sql.indexOf('), attribute_values'));
      expect(baseWhere).toContain(`p."status" = 'PUBLISHED'`);
      expect(baseWhere).toContain('LOWER(t."name") = LOWER(?)');
      expect(baseWhere).toContain('MATCH(p."searchText") AGAINST(? IN BOOLEAN MODE)');
      expect(baseWhere).not.toContain('p."categoryId" = ?');
      expect(sql).toContain('AS "f_brand"');
      expect(sql).toContain('AS "f_a0"');
    });

    it('counts each facet without its own flag', () => {
      const sql = flat(facetQuery(filters, NOW));
      expect(sql).toContain(
        'JOIN "Brand" t ON t."id" = b."brandId" WHERE b."f_category" AND b."f_price" AND b."f_sellable" AND b."f_a0"',
      );
      expect(sql).toContain(
        'JOIN "Category" t ON t."id" = b."categoryId" WHERE b."f_brand" AND b."f_price" AND b."f_sellable" AND b."f_a0"',
      );
      // The price range keeps inStock at any price and drops the bounds.
      expect(sql).toContain('WHERE b."f_brand" AND b."f_category" AND b."f_sellable_any" AND b."f_a0"');
      expect(sql).toContain('WHERE b."f_brand" AND b."f_category" AND b."f_price" AND b."f_sellable" AND b."f_a0"');
      expect(sql).toContain('(d."key" = ? OR b."f_a0")');
    });

    it('works out once per product whether it can be bought, twice with price bounds and inStock', () => {
      const stockLookups = (sql: Prisma.Sql) => {
        const text = flat(sql);
        return text.slice(0, text.indexOf('), attribute_values')).split('FROM "StockLevel" sl').length - 1;
      };
      expect(stockLookups(facetQuery({ visibility: 'PUBLIC' }, NOW))).toBe(1);
      expect(stockLookups(facetQuery({ visibility: 'PUBLIC', inStock: false }, NOW))).toBe(1);
      expect(stockLookups(facetQuery({ visibility: 'PUBLIC', inStock: true, priceMin: new Decimal(5) }, NOW))).toBe(2);
      expect(flat(facetQuery({ visibility: 'PUBLIC', inStock: false }, NOW))).toContain(
        'WHERE b."f_brand" AND b."f_category" AND b."f_price" AND NOT b."f_sellable"',
      );
    });

    it('reads attribute values without LATERAL, grouping spellings that differ in case', () => {
      const sql = flat(facetQuery(filters, NOW));
      expect(sql).toContain(`JSON_UNQUOTE(JSON_EXTRACT(b."attributes", CONCAT('$."', d."key", '"')))`);
      expect(sql).toContain(`JSON_UNQUOTE(JSON_EXTRACT(v."optionValues", CONCAT('$."', d."key", '"')))`);
      expect(sql).toContain('MIN(kv."value" COLLATE utf8mb4_bin) AS "value"');
      expect(sql).toContain('GROUP BY kv."key", LOWER(kv."value")');
      expect(sql).not.toMatch(POSTGRES_ONLY);
    });

    it('bounds every facet list and ranks its rows', () => {
      const query = facetQuery({ visibility: 'PUBLIC' }, NOW);
      expect(query.values.filter((value) => value === FACET_VALUES_LIMIT).length).toBeGreaterThanOrEqual(3);
      expect(query.values).toContain(FACET_ATTRIBUTES_LIMIT);
      expect(flat(query)).toContain('ROW_NUMBER() OVER (ORDER BY COUNT(*) DESC, t."name", t."id") AS "rank"');
    });
  });

  describe('suggestionQuery', () => {
    it('binds the prefix, ranks names starting with it, then containing it, and caps each list', () => {
      const query = suggestionQuery('gal', 5);
      const sql = flat(query);
      expect(sql).toContain(
        'ORDER BY (x."name" COLLATE utf8mb4_unicode_520_ci LIKE ?) DESC, ' +
          '(x."name" COLLATE utf8mb4_unicode_520_ci LIKE ?) DESC, x."name", x."id"',
      );
      expect(sql).toContain(`x."status" = 'PUBLISHED'`);
      expect(sql).toContain('p."brandId" = x."id"');
      expect(sql).toContain('p."categoryId" = x."id"');
      expect(query.values.filter((value) => value === 5)).toHaveLength(3);
      expect(query.values).toEqual(expect.arrayContaining(['gal%', '%gal%']));
      expect(sql).not.toMatch(POSTGRES_ONLY);
    });

    it('asks every word of the prefix to be in the name, wildcards literal', () => {
      const query = suggestionQuery('50%_off kente', 3);
      expect(flat(query)).toContain(
        'WHERE x."name" COLLATE utf8mb4_unicode_520_ci LIKE ? AND x."name" COLLATE utf8mb4_unicode_520_ci LIKE ? AND',
      );
      expect(query.values).toEqual(expect.arrayContaining(['50\\%\\_off kente%', '%50%', '%off%', '%kente%']));
    });
  });

  describe('ordering and paging', () => {
    it('needs a text match to sort by relevance, and a collection to sort by position', () => {
      expect(() => sortKey('RELEVANCE', undefined)).toThrow('RELEVANCE sort needs a text match');
      expect(() => sortKey('POSITION', undefined)).toThrow('POSITION sort needs a collection');
      expect(sortKey('NAME', undefined).sql).toBe('p."name" COLLATE utf8mb4_unicode_520_ci');
      expect(sortKey('RATING', undefined).sql).toBe('p."ratingAverage"');
    });

    it('sorts by units sold over the window from a bound date, and by the lowest matching price', () => {
      const popularity = sortKey('POPULARITY', undefined, undefined, { filters: { visibility: 'PUBLIC' }, now: NOW });
      expect(flat(popularity)).toBe(
        '(SELECT COALESCE(SUM(a."unitsSold" - a."unitsRefunded"), 0) FROM "AnalyticsDailyVariant" a ' +
          'WHERE a."productId" = p."id" AND a."day" >= CAST(? AS DATE))',
      );
      expect(popularity.values).toEqual(['2026-10-26']);
      const price = sortKey('PRICE', undefined, undefined, {
        filters: { visibility: 'PUBLIC', priceMin: new Decimal('50'), inStock: true },
        now: NOW,
      });
      expect(flat(price)).toContain(
        'AND v."price" >= CAST(? AS DECIMAL(65,2)) AND EXISTS ( SELECT 1 FROM "StockLevel"',
      );
    });

    it('breaks ties by id, compares the cursor key in its own type, and writes timestamps as ISO text', () => {
      const query = pageQuery({
        conditions: [Prisma.sql`p."isActive"`],
        key: sortKey('CREATED_AT', undefined),
        sort: 'CREATED_AT',
        direction: 'DESC',
        cursor: { sort: 'CREATED_AT', direction: 'DESC', key: '2026-01-01T00:00:00.000000', id: 'p9' },
        limit: 11,
      });
      const sql = flat(query);
      expect(sql).toContain(`'k', DATE_FORMAT(page."k", '%Y-%m-%dT%H:%i:%s.%f')`);
      expect(sql).toContain('ROW_NUMBER() OVER (ORDER BY m."k" DESC, m."id") AS "n"');
      expect(sql).toContain(
        'WHERE (m."k" < CAST(? AS DATETIME(3)) OR (m."k" = CAST(? AS DATETIME(3)) AND m."id" > ?)) ORDER BY m."k" DESC, m."id" LIMIT ?',
      );
      expect(query.values).toEqual(['2026-01-01T00:00:00.000000', '2026-01-01T00:00:00.000000', 'p9', 11]);
      expect(sql).not.toMatch(POSTGRES_ONLY);
    });

    it('compares a relevance, price or rating key as an exact decimal', () => {
      const query = pageQuery({
        conditions: [],
        key: Prisma.sql`p."ratingAverage"`,
        sort: 'RATING',
        direction: 'ASC',
        nullable: true,
        cursor: { sort: 'RATING', direction: 'ASC', key: 4.67, id: 'p9' },
        limit: 3,
      });
      expect(flat(query)).toContain(
        'WHERE (m."k" > CAST(? AS DECIMAL(65,6)) OR (m."k" = CAST(? AS DECIMAL(65,6)) AND m."id" > ?) OR m."k" IS NULL)',
      );
      expect(query.values.slice(0, 2)).toEqual(['4.67', '4.67']);
    });

    it('puts rows without a price or rating last in either direction, and pages past them by id', () => {
      for (const direction of ['ASC', 'DESC'] as const) {
        const sql = flat(
          pageQuery({
            conditions: [],
            key: sortKey('RATING', undefined),
            sort: 'RATING',
            direction,
            nullable: true,
            limit: 3,
          }),
        );
        expect(sql).toContain(`ORDER BY (m."k" IS NULL), m."k" ${direction}, m."id" LIMIT ?`);
      }
      const afterNull = pageQuery({
        conditions: [],
        key: sortKey('RATING', undefined),
        sort: 'RATING',
        direction: 'DESC',
        nullable: true,
        cursor: { sort: 'RATING', direction: 'DESC', key: null, id: 'p9' },
        limit: 3,
      });
      expect(flat(afterNull)).toContain('WHERE (m."k" IS NULL AND m."id" > ?)');
      expect(afterNull.values).toEqual(['p9', 3]);
    });

    it('counts every match, not only those after the cursor', () => {
      const sql = flat(
        pageQuery({ conditions: [], key: sortKey('NAME', undefined), sort: 'NAME', direction: 'ASC', limit: 3 }),
      );
      expect(sql).toContain(`JSON_OBJECT( 'total', (SELECT COUNT(*) FROM matched)`);
      expect(sql).toContain(`'k', page."k"`);
      expect(sql).not.toContain('m."k" >');
    });

    it('asks only whether some product matches', () => {
      expect(flat(existsQuery([Prisma.sql`p."isActive"`]))).toBe(
        'SELECT 1 AS "found" FROM "Product" p WHERE p."isActive" LIMIT 1',
      );
    });
  });
});
