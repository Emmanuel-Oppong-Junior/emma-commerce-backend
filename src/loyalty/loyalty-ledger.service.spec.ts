import { Prisma } from '../generated/prisma/client';
import { LoyaltyLedger } from './loyalty-ledger.service';

describe('LoyaltyLedger.lockAccount', () => {
  const ledger = new LoyaltyLedger({} as never, {} as never, {} as never);

  it('creates the account when missing (ON CONFLICT on PostgreSQL) and then locks its row', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      $queryRaw: jest.fn().mockResolvedValue([{ balance: 120, debt: 0 }]),
    };

    await expect(ledger.lockAccount(tx as never, 'user1')).resolves.toEqual({ balance: 120, debt: 0 });

    const [insert] = tx.$executeRaw.mock.calls[0] as [Prisma.Sql];
    expect(insert.text).toBe(
      'INSERT INTO "LoyaltyAccount" ("userId", "updatedAt") VALUES ($1, CURRENT_TIMESTAMP) ON CONFLICT ("userId") DO NOTHING',
    );
    expect(insert.values).toEqual(['user1']);
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.$queryRaw.mock.invocationCallOrder[0]);
  });
});
