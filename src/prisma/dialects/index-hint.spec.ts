import { Prisma } from '../../generated/prisma/client';
import { forceIndex } from './index-hint';

describe('forceIndex', () => {
  it('adds nothing on PostgreSQL, which locks in ORDER BY order', () => {
    expect(forceIndex('StockLevel_variantId_locationId_key', 'postgresql')).toBe(Prisma.empty);
  });

  it('names the index on MySQL, so rows are locked in its order', () => {
    expect(forceIndex('StockLevel_variantId_locationId_key', 'mysql').sql).toBe(
      'FORCE INDEX ("StockLevel_variantId_locationId_key")',
    );
  });

  it('refuses a name that is not a plain identifier', () => {
    expect(() => forceIndex('x") ; DROP TABLE y; --', 'mysql')).toThrow(/is not an index name/);
  });
});
