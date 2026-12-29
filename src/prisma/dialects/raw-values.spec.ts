import { Prisma } from '../../generated/prisma/client';
import { rawBoolean, rawInteger } from './raw-values';

describe('rawInteger', () => {
  it('reads a count or sum as PostgreSQL (number, bigint, numeric) or MySQL (BIGINT, DECIMAL) returns it', () => {
    expect(rawInteger(7, 'unitsSold')).toBe(7);
    expect(rawInteger(BigInt(12), 'paidOrders')).toBe(12);
    expect(rawInteger(new Prisma.Decimal('24317'), 'monthIndex')).toBe(24317);
    expect(rawInteger(new Prisma.Decimal('-3'), 'unitsRestocked')).toBe(-3);
    expect(rawInteger(new Prisma.Decimal('5.000'), 'units')).toBe(5);
  });

  it.each([
    [null],
    [undefined],
    ['7'],
    [2.5],
    [new Prisma.Decimal('2.5')],
    [BigInt(Number.MAX_SAFE_INTEGER) + BigInt(1)],
    [Number.NaN],
  ])('refuses %p, naming the column', (value) => {
    expect(() => rawInteger(value, 'orders')).toThrow(/^orders is not a whole number: /);
  });
});

describe('rawBoolean', () => {
  it("reads PostgreSQL's boolean and MySQL's TINYINT(1)", () => {
    expect(rawBoolean(true, 'isActive')).toBe(true);
    expect(rawBoolean(false, 'isActive')).toBe(false);
    expect(rawBoolean(1, 'isActive')).toBe(true);
    expect(rawBoolean(0, 'isActive')).toBe(false);
  });

  it.each([[null], [2], ['true'], [BigInt(1)]])('refuses %p, naming the column', (value) => {
    expect(() => rawBoolean(value, 'isActive')).toThrow(/^isActive is not a boolean: /);
  });
});
