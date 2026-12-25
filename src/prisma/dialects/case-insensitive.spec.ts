import { caseInsensitive } from './case-insensitive';

describe('caseInsensitive', () => {
  it("asks PostgreSQL for Prisma's insensitive mode", () => {
    expect(caseInsensitive({ contains: 'adwoa' }, 'postgresql')).toEqual({ contains: 'adwoa', mode: 'insensitive' });
  });

  it("sends MySQL the filter as it is, for the column's collation to ignore case", () => {
    const filter = { equals: 'SKU-1' };
    expect(caseInsensitive(filter, 'mysql')).toBe(filter);
    expect(filter).toEqual({ equals: 'SKU-1' });
  });
});
