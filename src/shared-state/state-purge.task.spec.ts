import { STATE_PURGE_BATCH, StatePurgeTask } from './state-purge.task';

const NOW = new Date('2026-12-26T10:40:00.000Z');

function build(deletedPerBatch: (number | null)[]) {
  const tx = { $queryRaw: jest.fn() };
  const prisma = { $transaction: jest.fn((work: (client: typeof tx) => Promise<unknown>) => work(tx)) };
  const entries = { purgeExpired: jest.fn() };
  const logger = { log: jest.fn() };
  // null: the lock is taken by another run (pg_try_advisory_xact_lock answers false).
  for (const deleted of deletedPerBatch) {
    tx.$queryRaw.mockResolvedValueOnce([{ locked: deleted !== null }]);
    if (deleted !== null) entries.purgeExpired.mockResolvedValueOnce(deleted);
  }
  const task = new StatePurgeTask(prisma as never, entries as never, logger as never);
  return { task, prisma, entries, logger };
}

describe('StatePurgeTask', () => {
  it('deletes expired rows batch by batch, each under the purge lock, until a batch deletes nothing', async () => {
    // The second batch deletes fewer than it found: steps refreshed some of its rows meanwhile, more may be left.
    const { task, prisma, entries, logger } = build([STATE_PURGE_BATCH, 3, 997, 0]);

    await expect(task.purge(NOW)).resolves.toBe(STATE_PURGE_BATCH + 1_000);

    expect(prisma.$transaction).toHaveBeenCalledTimes(4);
    expect(entries.purgeExpired).toHaveBeenCalledWith(expect.anything(), NOW, STATE_PURGE_BATCH);
    expect(logger.log).toHaveBeenCalledWith(
      `Expired state purged | entries: ${STATE_PURGE_BATCH + 1_000}`,
      'StatePurgeTask',
    );
  });

  it('skips while another instance holds the lock, and stops when it takes it between batches', async () => {
    const skipped = build([null]);
    await expect(skipped.task.purge(NOW)).resolves.toBeNull();
    expect(skipped.entries.purgeExpired).not.toHaveBeenCalled();
    expect(skipped.logger.log).toHaveBeenCalledWith(
      'Skipped: another instance is already purging expired state',
      'StatePurgeTask',
    );

    const interrupted = build([STATE_PURGE_BATCH, null]);
    await expect(interrupted.task.purge(NOW)).resolves.toBe(STATE_PURGE_BATCH);
  });
});
