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
  it('reads counts as the bigints both databases return and amounts as decimals', async () => {
    const { repository } = repositoryAnswering([
      {
        riderId: 'r1',
        riderName: 'Kofi',
        collectionsCount: 3n,
        collectedTotal: new Prisma.Decimal('450.00'),
        outstandingCount: 1n,
        outstandingTotal: '150.00',
        paidOutCount: 0n,
        paidOutTotal: 0,
        remittancesCount: 2n,
        remittedTotal: new Prisma.Decimal('300.00'),
        discrepancyCount: 1n,
        shortTotal: new Prisma.Decimal('5.00'),
        overTotal: new Prisma.Decimal('0'),
      },
    ]);

    const [row] = await repository.findRiderCashRows(from, to);

    expect(row).toEqual({
      riderId: 'r1',
      riderName: 'Kofi',
      collectionsCount: 3,
      collectedTotal: new Prisma.Decimal('450'),
      outstandingCount: 1,
      outstandingTotal: new Prisma.Decimal('150'),
      paidOutCount: 0,
      paidOutTotal: new Prisma.Decimal('0'),
      remittancesCount: 2,
      remittedTotal: new Prisma.Decimal('300'),
      discrepancyCount: 1,
      shortTotal: new Prisma.Decimal('5'),
      overTotal: new Prisma.Decimal('0'),
    });
  });

  it('joins every rider with collections, payouts or remittances without FULL OUTER JOIN or FILTER', async () => {
    const { repository, $queryRaw } = repositoryAnswering([]);

    await repository.findRiderCashRows(from, to, 'r1');

    const sql = statement($queryRaw.mock.calls[0] as unknown[]);
    expect(sql.text).not.toMatch(/FULL OUTER JOIN|FILTER|::/);
    expect(sql.text).toContain('SELECT "riderId" FROM collected UNION SELECT "riderId" FROM remitted');
    expect(sql.values).toEqual([from, to, 'r1', from, to, 'r1', from, to, 'r1']);
  });

  it('counts the uncollected deliveries as a number', async () => {
    const { repository } = repositoryAnswering([{ count: 2n, total: new Prisma.Decimal('99.50') }], []);

    await expect(repository.findUncollectedDeliveries(from, to)).resolves.toEqual({
      count: 2,
      total: new Prisma.Decimal('99.5'),
      orders: [],
    });
  });
});
