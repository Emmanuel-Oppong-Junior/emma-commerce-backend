import { Prisma } from '../../generated/prisma/client';
import { integerResult } from './raw-results';

describe('integerResult', () => {
  const sum = Prisma.sql`sum("onHand") + ${2}`;

  it('casts to integer on PostgreSQL, as ::int did', () => {
    const sql = integerResult(sum, 'postgresql');
    expect(sql.text).toBe('CAST(sum("onHand") + $1 AS integer)');
    expect(sql.values).toEqual([2]);
  });

  it('casts to DOUBLE on MySQL, which reads as a number where its integer types read as BigInt or Decimal', () => {
    const sql = integerResult(sum, 'mysql');
    expect(sql.sql).toBe('CAST(sum("onHand") + ? AS DOUBLE)');
    expect(sql.values).toEqual([2]);
  });
});
