import { JobQueue } from '../jobs/job-queues';
import { MaintenanceScheduler } from './maintenance.scheduler';
import { MAINTENANCE_SCHEDULES, MaintenanceJob } from './maintenance-jobs';

describe('MaintenanceScheduler', () => {
  it('makes the maintenance queue run exactly the maintenance schedules', async () => {
    const jobs = { replaceSchedules: jest.fn().mockResolvedValue([]) };
    const scheduler = new MaintenanceScheduler(jobs as never, { log: jest.fn() } as never);

    await scheduler.onApplicationBootstrap();

    expect(jobs.replaceSchedules).toHaveBeenCalledTimes(1);
    expect(jobs.replaceSchedules).toHaveBeenCalledWith(JobQueue.MAINTENANCE, MAINTENANCE_SCHEDULES);
  });

  it('logs each retired schedule the queue removed', async () => {
    const jobs = { replaceSchedules: jest.fn().mockResolvedValue(['inventory.check-low-stock']) };
    const logger = { log: jest.fn() };

    await new MaintenanceScheduler(jobs as never, logger as never).onApplicationBootstrap();

    expect(logger.log).toHaveBeenCalledWith(
      'Removed the schedule of retired maintenance job "inventory.check-low-stock"',
      'Maintenance',
    );
  });

  it('keeps the cadence of the former crons, in UTC', () => {
    expect(MAINTENANCE_SCHEDULES).toEqual({
      [MaintenanceJob.ExpireAbandonedOrders]: { pattern: '0 * * * *', tz: 'UTC' },
      [MaintenanceJob.SweepPayments]: { pattern: '*/5 * * * *', tz: 'UTC' },
      [MaintenanceJob.DiffPreviousDayPayments]: { pattern: '30 1 * * *', tz: 'UTC' },
      [MaintenanceJob.ReconcileStock]: { pattern: '30 2 * * *', tz: 'UTC' },
      [MaintenanceJob.SendLowStockDigest]: { pattern: '0 6-21/3 * * *', tz: 'UTC' },
      [MaintenanceJob.WriteOffExpiredLots]: { pattern: '5 * * * *', tz: 'UTC' },
      [MaintenanceJob.PurgeNotifications]: { pattern: '15 3 * * *', tz: 'UTC' },
      [MaintenanceJob.RemindAbandonedCarts]: { pattern: '20 * * * *', tz: 'UTC' },
      [MaintenanceJob.PurgeGuestCarts]: { pattern: '45 3 * * *', tz: 'UTC' },
      [MaintenanceJob.ExpireLoyaltyPoints]: { pattern: '50 0 * * *', tz: 'UTC' },
      [MaintenanceJob.PurgeImports]: { pattern: '25 4 * * *', tz: 'UTC' },
      [MaintenanceJob.RollupAnalytics]: { pattern: '*/15 * * * *', tz: 'UTC' },
      [MaintenanceJob.PurgeExpiredState]: { pattern: '40 * * * *', tz: 'UTC' },
    });
  });

  it('fails startup when the queue rejects the schedules', async () => {
    const jobs = { replaceSchedules: jest.fn().mockRejectedValue(new Error('READONLY')) };

    await expect(
      new MaintenanceScheduler(jobs as never, { log: jest.fn() } as never).onApplicationBootstrap(),
    ).rejects.toThrow('READONLY');
  });
});
