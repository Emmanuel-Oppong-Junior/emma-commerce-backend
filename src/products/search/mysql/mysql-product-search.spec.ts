import { Prisma } from '../../../generated/prisma/client';
import { decodeCursor } from '../postgres/search-cursor';
import { MysqlProductSearch } from './mysql-product-search';

describe('MysqlProductSearch', () => {
  const prisma = { $queryRaw: jest.fn() };
  const synonyms = { findAll: jest.fn().mockResolvedValue([]) };
  const search = new MysqlProductSearch(prisma as never, synonyms as never);
  const sql = (call: number) => (prisma.$queryRaw.mock.calls[call][0] as Prisma.Sql).sql;

  beforeEach(() => prisma.$queryRaw.mockReset());

  it('reads the JSON document as MariaDB (text) or MySQL (JSON) sends it, in its rows’ order', async () => {
    const rows = [
      { id: 'p2', k: 'Banana', n: 2 },
      { id: 'p1', k: 'Apple', n: 1 },
      { id: 'p3', k: 'Cherry', n: 3 },
    ];
    for (const page of [JSON.stringify({ total: 7, rows }), { total: 7, rows }]) {
      prisma.$queryRaw.mockResolvedValueOnce([{ page }]);
      const result = await search.search({
        filters: { visibility: 'PUBLIC' },
        sort: { key: 'NAME', direction: 'ASC' },
        first: 2,
      });
      expect(result.items.map((item) => item.id)).toEqual(['p1', 'p2']);
      expect(result.hasNextPage).toBe(true);
      expect(result.totalCount).toBe(7);
      expect(decodeCursor(result.items[1].cursor, 'NAME', 'ASC')).toEqual({
        sort: 'NAME',
        direction: 'ASC',
        mode: undefined,
        key: 'Banana',
        id: 'p2',
      });
    }
  });

  it('falls back to names when full text finds nothing, and pages on in that mode', async () => {
    prisma.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ page: { total: 1, rows: [{ id: 'p1', k: 1, n: 1 }] } }]);
    const result = await search.search({
      filters: { visibility: 'PUBLIC', text: 'galax' },
      sort: { key: 'RELEVANCE', direction: 'DESC' },
      first: 10,
    });
    expect(sql(0)).toContain('MATCH(p."searchText") AGAINST(? IN BOOLEAN MODE)');
    expect(sql(1)).toContain('p."name" COLLATE utf8mb4_unicode_520_ci LIKE ?');
    expect(sql(1)).not.toContain('MATCH(');
    expect(decodeCursor(result.items[0].cursor, 'RELEVANCE', 'DESC')?.mode).toBe('FUZZY');
  });

  it('groups attribute values by key, keys by position, values by rank', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        facets: JSON.stringify({
          totalCount: 3,
          inStockCount: 2,
          price: { min: '50.00', max: '200.00' },
          brands: [
            { id: 'b2', name: 'Ama', count: 1, rank: 2 },
            { id: 'b1', name: 'Kofi', count: 2, rank: 1 },
          ],
          categories: [],
          attributes: [
            { key: 'colour', label: 'Colour', position: 1, value: 'Red', count: 1, rank: 2 },
            { key: 'material', label: 'Material', position: 0, value: 'Cotton', count: 2, rank: 1 },
            { key: 'colour', label: 'Colour', position: 1, value: 'Blue', count: 2, rank: 1 },
          ],
        }),
      },
    ]);
    const facets = await search.facets({ visibility: 'PUBLIC' });
    expect(facets).toEqual({
      totalCount: 3,
      inStockCount: 2,
      price: { min: new Prisma.Decimal('50.00'), max: new Prisma.Decimal('200.00') },
      brands: [
        { id: 'b1', name: 'Kofi', count: 2 },
        { id: 'b2', name: 'Ama', count: 1 },
      ],
      categories: [],
      attributes: [
        { key: 'material', label: 'Material', values: [{ value: 'Cotton', count: 2 }] },
        {
          key: 'colour',
          label: 'Colour',
          values: [
            { value: 'Blue', count: 2 },
            { value: 'Red', count: 1 },
          ],
        },
      ],
    });
  });

  it('has no price range when no variant is priced', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        facets: {
          totalCount: 0,
          inStockCount: 0,
          price: { min: null, max: null },
          brands: [],
          categories: [],
          attributes: [],
        },
      },
    ]);
    expect((await search.facets({ visibility: 'PUBLIC' })).price).toBeNull();
  });

  it('lists suggestions in their rank order', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        suggestions: {
          products: [
            { id: 'p2', name: 'Samsung Galaxy', rank: 2 },
            { id: 'p1', name: 'Galaxy Case', rank: 1 },
          ],
          brands: [],
          categories: [{ id: 'c1', name: 'Phones', rank: 1 }],
        },
      },
    ]);
    expect(await search.suggest('gal', 5)).toEqual({
      products: [
        { id: 'p1', name: 'Galaxy Case' },
        { id: 'p2', name: 'Samsung Galaxy' },
      ],
      brands: [],
      categories: [{ id: 'c1', name: 'Phones' }],
    });
  });
});
