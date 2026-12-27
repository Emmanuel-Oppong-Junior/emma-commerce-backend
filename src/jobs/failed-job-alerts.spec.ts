import { Job } from 'bullmq';
import { FailedJobAlerts } from './failed-job-alerts';
import { RedisExpiringKeys } from '../shared-state/redis-expiring-keys';

const job = (attemptsMade: number, attempts = 3) =>
  ({ id: 'j1', name: 'email.order_placed.v1', queueName: 'notifications', attemptsMade, opts: { attempts } }) as Job;

describe('FailedJobAlerts', () => {
  const build = () => {
    const claimed = new Set<string>();
    const redis = {
      set: jest.fn(async (key: string) => (claimed.has(key) ? null : (claimed.add(key), 'OK'))),
    };
    const staffAlerts = { jobsFailed: jest.fn() };
    const logger = { error: jest.fn() };
    const alerts = new FailedJobAlerts(new RedisExpiringKeys(redis as never), staffAlerts as never, logger as never);
    return { alerts, staffAlerts, logger };
  };

  it('alerts the jobs.manage holders once a job has spent its attempts, once per queue in a burst (UAT-124)', async () => {
    const { alerts, staffAlerts } = build();
    const now = Date.UTC(2026, 11, 23, 10, 30);

    await alerts.alertIfExhausted(job(2), now);
    expect(staffAlerts.jobsFailed).not.toHaveBeenCalled();

    await alerts.alertIfExhausted(job(3), now);
    await alerts.alertIfExhausted(job(3), now + 1000);
    await alerts.alertIfExhausted(undefined, now);

    expect(staffAlerts.jobsFailed).toHaveBeenCalledTimes(1);
    expect(staffAlerts.jobsFailed).toHaveBeenCalledWith(
      { queue: 'notifications', jobName: 'email.order_placed.v1' },
      `jobs-failed:notifications:${Date.UTC(2026, 11, 23, 10)}`,
    );
  });

  it('logs an alert that could not be sent instead of throwing into the worker', async () => {
    const { alerts, staffAlerts, logger } = build();
    staffAlerts.jobsFailed.mockRejectedValue(new Error('database down'));

    alerts.onFailed(job(3));
    await new Promise((resolve) => setImmediate(resolve));

    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('database down'), undefined, 'FailedJobAlerts');
  });
});
