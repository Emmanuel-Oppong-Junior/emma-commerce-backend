import { Prisma } from '../../generated/prisma/client';
import { CashRepository } from './cash.repository';

const from = new Date('2026-12-01T00:00:00Z');
const to = new Date('2026-12-02T00:00:00Z');

function repositoryAnswering(...results: unknown[][]) {
  const $queryRaw = jest.fn();
  for (const rows of results) $queryRaw.mockResolvedValueOnce(rows);
  return { repository: new CashRepository({ $queryRaw } as never), $queryRaw };
}

const statement = (call: unknown[]) => Prisma.sql(call[0] as TemplateStringsArray, ...call.slice(1));

describe('CashRepository report queries', () => {
  it('joins every rider with collections, payouts or remittances in SQL MySQL runs too', async () => {
    const { repository, $queryRaw } = repositoryAnswering([]);

    await repository.findRiderCashRows(from, to, 'r1');

    const sql = statement($queryRaw.mock.calls[0] as unknown[]);
    expect(sql.text).not.toMatch(/FULL OUTER JOIN|FILTER|::/);
    expect(sql.text).toContain('SELECT "riderId" FROM collected UNION SELECT "riderId" FROM remitted');
    expect(sql.text).toContain('CAST(count(CASE WHEN cc."remittanceId" IS NULL THEN 1 END) AS integer)');
    expect(sql.values).toEqual([from, to, 'r1', from, to, 'r1', from, to, 'r1']);
  });

  it('counts the uncollected deliveries as an integer', async () => {
    const total = new Prisma.Decimal('99.50');
    const { repository, $queryRaw } = repositoryAnswering([{ count: 2, total }], []);

    await expect(repository.findUncollectedDeliveries(from, to)).resolves.toEqual({ count: 2, total, orders: [] });

    expect(statement($queryRaw.mock.calls[0] as unknown[]).text).toContain('SELECT CAST(count(*) AS integer) AS count');
  });
});
