import { LoyaltyLedger } from './loyalty-ledger.service';

function ledgerTx(...lockedRows: { balance: number; debt: number }[][]) {
  const $queryRaw = jest.fn();
  for (const rows of lockedRows) $queryRaw.mockResolvedValueOnce(rows);
  return { $queryRaw, loyaltyAccount: { createMany: jest.fn().mockResolvedValue({ count: 1 }) } };
}

describe('LoyaltyLedger.lockAccount', () => {
  const ledger = new LoyaltyLedger({} as never, {} as never, {} as never);

  it('locks an existing account without inserting (an insert meeting the row would share-lock it on MySQL)', async () => {
    const tx = ledgerTx([{ balance: 120, debt: 0 }]);

    await expect(ledger.lockAccount(tx as never, 'user1')).resolves.toEqual({ balance: 120, debt: 0 });

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.loyaltyAccount.createMany).not.toHaveBeenCalled();
  });

  it('creates a missing account, tolerating one created meanwhile, then locks it', async () => {
    const tx = ledgerTx([], [{ balance: 0, debt: 0 }]);

    await expect(ledger.lockAccount(tx as never, 'user1')).resolves.toEqual({ balance: 0, debt: 0 });

    expect(tx.loyaltyAccount.createMany).toHaveBeenCalledWith({ data: [{ userId: 'user1' }], skipDuplicates: true });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('fails when the account cannot be created', async () => {
    const tx = ledgerTx([], []);

    await expect(ledger.lockAccount(tx as never, 'user1')).rejects.toThrow('could not be created');
  });
});
