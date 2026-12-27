import { Job } from 'bullmq';
import { MaintenanceProcessor } from './maintenance.processor';
import { MaintenanceJob } from './maintenance-jobs';
import { ANALYTICS_REBUILD_JOB } from '../analytics/rollup/analytics-rollup.service';
import { CDN_FLUSH_JOB } from '../cdn/cdn-purges';
import { Prisma } from '../generated/prisma/client';

function buildProcessor() {
  const expiredOrders = { cancelAbandonedOrders: jest.fn().mockResolvedValue(undefined) };
  const payments = {
    sweep: jest.fn().mockResolvedValue(undefined),
    diffPreviousDay: jest.fn().mockResolvedValue(undefined),
  };
  const stock = { reconcile: jest.fn().mockResolvedValue([]) };
  const lowStockDigest = { send: jest.fn().mockResolvedValue(null) };
  const lotExpiry = { writeOffExpired: jest.fn().mockResolvedValue(null) };
  const notificationRetention = { purge: jest.fn().mockResolvedValue(null) };
  const abandonedCarts = { run: jest.fn().mockResolvedValue(null) };
  const guestCarts = { purge: jest.fn().mockResolvedValue(0) };
  const loyaltyExpiry = { expire: jest.fn().mockResolvedValue(0) };
  const importRetention = { purge: jest.fn().mockResolvedValue(0) };
  const analyticsRollup = {
    rebuildRecent: jest.fn().mockResolvedValue(undefined),
    rebuildJob: jest.fn().mockResolvedValue(undefined),
  };
  const cdnPurges = { enqueue: jest.fn().mockResolvedValue(undefined), flush: jest.fn().mockResolvedValue(undefined) };
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const failedJobAlerts = { onFailed: jest.fn() };
  const statePurge = { purge: jest.fn().mockResolvedValue(0) };
  const processor = new MaintenanceProcessor(
    expiredOrders as never,
    payments as never,
    stock as never,
    logger as never,
    { observeJob: (_job: unknown, work: () => Promise<unknown>) => work() } as never,
    lowStockDigest as never,
    lotExpiry as never,
    notificationRetention as never,
    abandonedCarts as never,
    guestCarts as never,
    loyaltyExpiry as never,
    importRetention as never,
    analyticsRollup as never,
    cdnPurges as never,
    failedJobAlerts as never,
    statePurge as never,
  );
  processor.retryDelaysMs = [0, 0];
  return {
    processor,
    failedJobAlerts,
    expiredOrders,
    payments,
    stock,
    lowStockDigest,
    lotExpiry,
    notificationRetention,
    abandonedCarts,
    guestCarts,
    loyaltyExpiry,
    importRetention,
    analyticsRollup,
    cdnPurges,
    statePurge,
    logger,
  };
}

const job = (name: string) => ({ name, id: '1', queueName: 'maintenance', attemptsMade: 1, opts: {}, data: {} }) as Job;

describe('MaintenanceProcessor', () => {
  it.each([
    [MaintenanceJob.ExpireAbandonedOrders, 'expiredOrders', 'cancelAbandonedOrders'],
    [MaintenanceJob.SweepPayments, 'payments', 'sweep'],
    [MaintenanceJob.DiffPreviousDayPayments, 'payments', 'diffPreviousDay'],
    [MaintenanceJob.ReconcileStock, 'stock', 'reconcile'],
    [MaintenanceJob.SendLowStockDigest, 'lowStockDigest', 'send'],
    [MaintenanceJob.WriteOffExpiredLots, 'lotExpiry', 'writeOffExpired'],
    [MaintenanceJob.PurgeNotifications, 'notificationRetention', 'purge'],
    [MaintenanceJob.RemindAbandonedCarts, 'abandonedCarts', 'run'],
    [MaintenanceJob.PurgeGuestCarts, 'guestCarts', 'purge'],
    [MaintenanceJob.ExpireLoyaltyPoints, 'loyaltyExpiry', 'expire'],
    [MaintenanceJob.PurgeImports, 'importRetention', 'purge'],
    [MaintenanceJob.RollupAnalytics, 'analyticsRollup', 'rebuildRecent'],
    [MaintenanceJob.PurgeExpiredState, 'statePurge', 'purge'],
    [ANALYTICS_REBUILD_JOB, 'analyticsRollup', 'rebuildJob'],
    ['catalogue.changed.v1', 'cdnPurges', 'enqueue'],
    [CDN_FLUSH_JOB, 'cdnPurges', 'flush'],
  ] as const)('runs %s through %s.%s exactly once', async (name, target, method) => {
    const built = buildProcessor();

    await built.processor.process(job(name));

    const task = built[target] as unknown as Record<string, jest.Mock>;
    expect(task[method]).toHaveBeenCalledTimes(1);
    const allCalls = [
      built.expiredOrders.cancelAbandonedOrders,
      built.payments.sweep,
      built.payments.diffPreviousDay,
      built.stock.reconcile,
      built.lowStockDigest.send,
      built.lotExpiry.writeOffExpired,
      built.notificationRetention.purge,
      built.abandonedCarts.run,
      built.guestCarts.purge,
      built.loyaltyExpiry.expire,
      built.importRetention.purge,
      built.analyticsRollup.rebuildRecent,
      built.analyticsRollup.rebuildJob,
      built.cdnPurges.enqueue,
      built.cdnPurges.flush,
      built.statePurge.purge,
    ].reduce((total, mock) => total + mock.mock.calls.length, 0);
    expect(allCalls).toBe(1);
  });

  it('hands a rebuild job its days', async () => {
    const built = buildProcessor();
    const rebuild = { ...job(ANALYTICS_REBUILD_JOB), data: { from: '2026-01-01', to: '2026-02-01' } } as unknown as Job;

    await built.processor.process(rebuild);

    expect(built.analyticsRollup.rebuildJob).toHaveBeenCalledWith({ from: '2026-01-01', to: '2026-02-01' });
  });

  it('hands a catalogue change event its payload', async () => {
    const built = buildProcessor();
    const payload = { reason: 'product', ids: ['p1'] };
    const event = { ...job('catalogue.changed.v1'), data: { eventId: 'e1', aggregateId: 'product', payload } } as Job;

    await built.processor.process(event);

    expect(built.cdnPurges.enqueue).toHaveBeenCalledWith(payload);
  });

  it('fails a job with an unknown name so it lands in the failed set', async () => {
    await expect(buildProcessor().processor.process(job('orders.archive'))).rejects.toThrow(
      'Unknown maintenance job "orders.archive"',
    );
  });

  it('propagates a task failure to BullMQ', async () => {
    const built = buildProcessor();
    built.payments.sweep.mockRejectedValue(new Error('Paystack unreachable'));

    await expect(built.processor.process(job(MaintenanceJob.SweepPayments))).rejects.toThrow('Paystack unreachable');
  });

  it('runs a job again when the database pool is busy, then succeeds', async () => {
    const built = buildProcessor();
    const busy = new Prisma.PrismaClientKnownRequestError(
      'Transaction API error: Unable to start a transaction in the given time',
      { code: 'P2028', clientVersion: 'test' },
    );
    built.payments.sweep.mockRejectedValueOnce(busy).mockResolvedValueOnce(undefined);

    await built.processor.process(job(MaintenanceJob.SweepPayments));

    expect(built.payments.sweep).toHaveBeenCalledTimes(2);
    expect(built.logger.warn).toHaveBeenCalledWith(expect.stringContaining('retry 1/2'), 'MaintenanceProcessor');
  });

  it('fails after the retries when the pool stays busy', async () => {
    const built = buildProcessor();
    const timeout = new Prisma.PrismaClientKnownRequestError('Timed out fetching a new connection', {
      code: 'P2024',
      clientVersion: 'test',
    });
    built.analyticsRollup.rebuildRecent.mockRejectedValue(timeout);

    await expect(built.processor.process(job(MaintenanceJob.RollupAnalytics))).rejects.toBe(timeout);
    expect(built.analyticsRollup.rebuildRecent).toHaveBeenCalledTimes(3);
  });

  it('does not run a job again for an error that is not a busy database', async () => {
    const built = buildProcessor();
    built.payments.sweep.mockRejectedValue(new Error('Paystack unreachable'));

    await expect(built.processor.process(job(MaintenanceJob.SweepPayments))).rejects.toThrow('Paystack unreachable');
    expect(built.payments.sweep).toHaveBeenCalledTimes(1);
  });

  it('logs a failure on the last attempt as an error naming the job, without its data', () => {
    const built = buildProcessor();
    const failed = { ...job(MaintenanceJob.SweepPayments), data: { secret: 'x' } } as unknown as Job;

    built.processor.onFailed(failed, new Error('Paystack unreachable'));

    expect(built.logger.error).toHaveBeenCalledWith(
      'Job failed | queue: maintenance | name: payments.sweep | id: 1 | attempt: 1/1 | Paystack unreachable | no attempts left; kept in the failed set',
      undefined,
      'MaintenanceProcessor',
    );
    expect(built.failedJobAlerts.onFailed).toHaveBeenCalledWith(failed);
  });
});
