import { Prisma } from '../../generated/prisma/client';
import { caseInsensitive, inIgnoringCase, likeIgnoringCase } from './case-insensitive';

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

describe('inIgnoringCase', () => {
  const sku = Prisma.raw('"sku"');

  it('compares lower(column) with the lower-cased values, once each, on PostgreSQL', () => {
    const condition = inIgnoringCase(sku, ['SEED-LAP-001', 'seed-lap-001', 'Imp-Mug'], 'postgresql');

    expect(condition.text).toBe('lower("sku") = ANY($1::text[])');
    expect(condition.values).toEqual([['seed-lap-001', 'imp-mug']]);
  });

  it("lists the values for the column's case-insensitive collation on MySQL", () => {
    const condition = inIgnoringCase(sku, ['SEED-LAP-001', 'seed-lap-001', 'Imp-Mug'], 'mysql');

    expect(condition.sql).toBe('"sku" IN (?,?)');
    expect(condition.values).toEqual(['seed-lap-001', 'imp-mug']);
  });

  it.each(['postgresql', 'mysql'] as const)('refuses an empty list on %s (IN () is not SQL)', (dialect) => {
    expect(() => inIgnoringCase(sku, [], dialect)).toThrow('inIgnoringCase needs at least one value');
  });
});

describe('likeIgnoringCase', () => {
  const sku = Prisma.raw('"sku"');

  it('matches with ILIKE on PostgreSQL, the pattern bound', () => {
    const condition = likeIgnoringCase(sku, 'SEED-LAP-00\\_', 'postgresql');

    expect(condition.text).toBe('"sku" ILIKE $1');
    expect(condition.values).toEqual(['SEED-LAP-00\\_']);
  });

  it("matches with LIKE on MySQL, for the column's case-insensitive collation", () => {
    const condition = likeIgnoringCase(sku, 'seed-lap-001', 'mysql');

    expect(condition.sql).toBe('"sku" LIKE ?');
    expect(condition.values).toEqual(['seed-lap-001']);
  });
});
