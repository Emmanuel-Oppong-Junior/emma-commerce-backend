import { Prisma } from '../../generated/prisma/client';
import { ANALYTICS_ROLLUP_LOCK_KEY } from '../../analytics/rollup/analytics-rollup.service';
import { ABANDONED_CART_LOCK_KEY } from '../../cart/abandoned/abandoned-cart.task';
import { IMPORT_RETENTION_LOCK_KEY } from '../../imports/import-retention.task';
import { LOT_EXPIRY_LOCK_KEY } from '../../inventory/lots/lots.service';
import { LOW_STOCK_DIGEST_LOCK_KEY } from '../../inventory/low-stock/low-stock-alerts.service';
import { STOCK_RECONCILIATION_LOCK_KEY } from '../../inventory/tasks/stock-reconciliation.task';
import { LOYALTY_EXPIRY_LOCK_KEY } from '../../loyalty/loyalty-expiry.task';
import { NOTIFICATION_RETENTION_LOCK_KEY } from '../../notifications/notification-retention.task';
import { ORDER_EXPIRY_LOCK_KEY } from '../../order/order.service';
import { PAYMENT_DIFF_LOCK_KEY, PAYMENT_SWEEP_LOCK_KEY } from '../../payment/payment-reconciliation.service';
import { lockSlot, TRANSACTION_LOCK_SLOTS, transactionLocksFor } from './transaction-locks';

/** A transaction answering `$queryRaw` with `results` in turn; `statements` reads what it was sent. */
function fakeDb(...results: unknown[][]) {
  const $queryRaw = jest.fn();
  for (const rows of results) $queryRaw.mockResolvedValueOnce(rows);
  const statements = (placeholders: 'pg' | 'mysql' = 'pg') =>
    ($queryRaw.mock.calls as [Prisma.Sql][]).map(([sql]) => ({
      text: placeholders === 'pg' ? sql.text : sql.sql,
      values: sql.values,
    }));
  return { db: { $queryRaw } as never, statements };
}

describe('TransactionLocks on PostgreSQL', () => {
  const locks = transactionLocksFor('postgresql');

  it.each([
    [{ id: 70_412_020 }, 'pg_advisory_xact_lock($1::bigint)', [70_412_020]],
    [{ hashtext: 'brand-names' }, 'pg_advisory_xact_lock(hashtext($1))', ['brand-names']],
    [
      { hashtextextended: 'cod-phone:+233201234567' },
      'pg_advisory_xact_lock(hashtextextended($1, 0))',
      ['cod-phone:+233201234567'],
    ],
  ])('locks %j with the advisory lock it always took', async (key, call, values) => {
    const { db, statements } = fakeDb([{ locked: 1 }]);

    await locks.lock(db, key);

    expect(statements()).toEqual([{ text: `SELECT 1 AS locked FROM ${call}`, values }]);
  });

  it.each([true, false])('try-locks without waiting and says whether it got the lock (%s)', async (locked) => {
    const { db, statements } = fakeDb([{ locked }]);

    await expect(locks.tryLock(db, { id: 70_412_007 })).resolves.toBe(locked);

    expect(statements()).toEqual([
      { text: 'SELECT pg_try_advisory_xact_lock($1::bigint) AS locked', values: [70_412_007] },
    ]);
  });
});

describe('TransactionLocks on MySQL', () => {
  const locks = transactionLocksFor('mysql');
  const key = { hashtext: 'staff-role-names' };
  const slot = lockSlot(key);

  it("locks the key's TransactionLock row until the transaction ends", async () => {
    const { db, statements } = fakeDb([{ id: slot }]);

    await locks.lock(db, key);

    expect(statements('mysql')).toEqual([
      { text: 'SELECT id FROM "TransactionLock" WHERE id = ? FOR UPDATE', values: [slot] },
    ]);
  });

  it('fails when the row is missing instead of running unlocked', async () => {
    const { db } = fakeDb([]);

    await expect(locks.lock(db, key)).rejects.toThrow(
      `TransactionLock row ${slot} is missing: the MySQL migrations insert rows 0-4095`,
    );
  });

  it('try-locks with SKIP LOCKED: true when it got the row', async () => {
    const { db, statements } = fakeDb([{ id: slot }]);

    await expect(locks.tryLock(db, key)).resolves.toBe(true);

    expect(statements('mysql')).toEqual([
      { text: 'SELECT id FROM "TransactionLock" WHERE id = ? FOR UPDATE SKIP LOCKED', values: [slot] },
    ]);
  });

  it('try-locks: false when another transaction holds the row', async () => {
    const { db, statements } = fakeDb([], [{ id: slot }]);

    await expect(locks.tryLock(db, key)).resolves.toBe(false);

    expect(statements('mysql')[1]).toEqual({ text: 'SELECT id FROM "TransactionLock" WHERE id = ?', values: [slot] });
  });

  it('try-locks: fails when the row is missing rather than never running the job', async () => {
    const { db } = fakeDb([], []);

    await expect(locks.tryLock(db, key)).rejects.toThrow(`TransactionLock row ${slot} is missing`);
  });
});

describe('lockSlot', () => {
  it('is the same for a key everywhere and within the 4,096 rows', () => {
    expect(lockSlot({ id: 70_412_020 })).toBe(lockSlot({ id: 70_412_020 }));
    expect(lockSlot({ hashtext: 'brand-names' })).toBe(2253);
    for (let id = 0; id < 100; id++) {
      expect(lockSlot({ id })).toBeGreaterThanOrEqual(0);
      expect(lockSlot({ id })).toBeLessThan(TRANSACTION_LOCK_SLOTS);
    }
  });

  it('tells the forms of one value apart, as PostgreSQL does', () => {
    expect(lockSlot({ hashtext: 'store.owners' })).not.toBe(lockSlot({ hashtextextended: 'store.owners' }));
  });

  it('gives every maintenance job its own row, so no job skips a run because another holds it', () => {
    const jobs = [
      ORDER_EXPIRY_LOCK_KEY,
      PAYMENT_SWEEP_LOCK_KEY,
      PAYMENT_DIFF_LOCK_KEY,
      STOCK_RECONCILIATION_LOCK_KEY,
      LOW_STOCK_DIGEST_LOCK_KEY,
      LOT_EXPIRY_LOCK_KEY,
      NOTIFICATION_RETENTION_LOCK_KEY,
      ABANDONED_CART_LOCK_KEY,
      LOYALTY_EXPIRY_LOCK_KEY,
      ANALYTICS_ROLLUP_LOCK_KEY,
      IMPORT_RETENTION_LOCK_KEY,
    ];
    expect(new Set(jobs.map((id) => lockSlot({ id }))).size).toBe(jobs.length);
  });

  it('spreads keys over the rows, so unrelated keys rarely wait for each other', () => {
    const slots = new Set(
      Array.from({ length: 4096 }, (_, index) => lockSlot({ hashtext: `recently-viewed:${index}` })),
    );
    expect(slots.size).toBeGreaterThan(2500);
  });
});
