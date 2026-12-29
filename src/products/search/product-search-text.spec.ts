import { Prisma } from '../../generated/prisma/client';
import { productSearchTextFor } from './product-search-text';

describe('ProductSearchText', () => {
  const db = () => ({ $executeRaw: jest.fn().mockResolvedValue(1) });

  it('leaves PostgreSQL to its search-vector triggers', async () => {
    const postgres = db();
    await productSearchTextFor('postgresql').refresh(postgres as never, { brandId: 'b1' });
    expect(postgres.$executeRaw).not.toHaveBeenCalled();
  });

  it('rebuilds the search text on MySQL in one statement on the given transaction', async () => {
    const mysql = db();
    await productSearchTextFor('mysql').refresh(mysql as never, { tagId: 't1' });
    expect(mysql.$executeRaw).toHaveBeenCalledTimes(1);
    const [statement] = mysql.$executeRaw.mock.calls[0] as [Prisma.Sql];
    expect(statement.sql).toMatch(/^UPDATE "Product" p SET p."searchText"/);
    expect(statement.values).toEqual(['t1']);
  });

  it('sends nothing on MySQL when no product changed', async () => {
    const mysql = db();
    await productSearchTextFor('mysql').refresh(mysql as never, { productIds: [] });
    expect(mysql.$executeRaw).not.toHaveBeenCalled();
  });
});
