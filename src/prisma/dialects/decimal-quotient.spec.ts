import { Prisma } from '../../generated/prisma/client';
import { decimalQuotient } from './decimal-quotient';

const goods = Prisma.sql`r.amount - ${'0.00'}`;
const charges = Prisma.sql`NULLIF(sum(c.charge) OVER (PARTITION BY c.id), 0)`;

describe('decimalQuotient', () => {
  it('divides as written on PostgreSQL, keeping each side whole', () => {
    const quotient = decimalQuotient(goods, charges, 'postgresql');

    expect(quotient.text).toBe('((r.amount - $1) / (NULLIF(sum(c.charge) OVER (PARTITION BY c.id), 0)))');
    expect(quotient.values).toEqual(['0.00']);
  });

  it('widens the dividend to 30 decimals on MySQL, so the quotient keeps them', () => {
    const quotient = decimalQuotient(goods, charges, 'mysql');

    expect(quotient.sql).toBe(
      '(CAST(r.amount - ? AS DECIMAL(65, 30)) / (NULLIF(sum(c.charge) OVER (PARTITION BY c.id), 0)))',
    );
    expect(quotient.values).toEqual(['0.00']);
  });
});
