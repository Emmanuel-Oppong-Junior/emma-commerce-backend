import { Prisma } from '../../../generated/prisma/client';
import { searchTextRefresh } from './search-text-sql';

const flat = (sql: Prisma.Sql) => sql.sql.replace(/\s+/g, ' ');

describe('searchTextRefresh', () => {
  it('rebuilds the text from the name, the brand, category, sub-category and tag names and the descriptions', () => {
    const sql = flat(searchTextRefresh({ productIds: ['p1'] })!);
    expect(sql).toMatch(/^UPDATE "Product" p SET p."searchText" = CONCAT_WS\(' ', p."name", /);
    expect(sql).toContain('(SELECT b."name" FROM "Brand" b WHERE b."id" = p."brandId")');
    expect(sql).toContain('(SELECT c."name" FROM "Category" c WHERE c."id" = p."categoryId")');
    expect(sql).toContain('(SELECT s."name" FROM "SubCategory" s WHERE s."id" = p."subcategoryId")');
    expect(sql).toContain(
      '(SELECT JSON_ARRAYAGG(t."name") FROM "_ProductToTag" pt JOIN "Tag" t ON t."id" = pt."B" WHERE pt."A" = p."id")',
    );
    expect(sql).toContain('p."shortDescription", p."description")');
  });

  it.each<[string, Parameters<typeof searchTextRefresh>[0], string, unknown[]]>([
    ['the products named', { productIds: ['p1', 'p2'] }, 'WHERE p."id" IN (?,?)', ['p1', 'p2']],
    ['the products of a brand', { brandId: 'b1' }, 'WHERE p."brandId" = ?', ['b1']],
    ['the products of a category', { categoryId: 'c1' }, 'WHERE p."categoryId" = ?', ['c1']],
    ['the products of a sub-category', { subcategoryId: 's1' }, 'WHERE p."subcategoryId" = ?', ['s1']],
    [
      'the products of a tag',
      { tagId: 't1' },
      'WHERE p."id" IN (SELECT pt."A" FROM "_ProductToTag" pt WHERE pt."B" = ?)',
      ['t1'],
    ],
  ])('touches only %s, in one statement with the ids bound', (_case, change, target, values) => {
    const query = searchTextRefresh(change)!;
    expect(flat(query).endsWith(target)).toBe(true);
    expect(query.values).toEqual(values);
  });

  it('writes nothing when no product changed', () => {
    expect(searchTextRefresh({ productIds: [] })).toBeNull();
  });
});
