import { INestApplication } from '@nestjs/common';
import { createTestApp } from '../helpers/app.helper';
import { clearQueues, getQueue } from '../helpers/worker.helper';
import { databaseStateBackend } from '../helpers/shared-state.helper';
import { JobQueue } from '../../src/jobs/job-queues';
import { DatabaseJobRunner } from '../../src/worker/database-job-runner';
import { MaintenanceScheduler } from '../../src/worker/maintenance.scheduler';

// CRON-06: background work must never fire inside an API (or e2e) app. It runs only in the ROLE=worker process, or
// next to the API in the ROLE=all one (one-process.e2e-spec.ts).
describe('Background jobs in API apps', () => {
  let app: INestApplication;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    await clearQueues(app);
  });

  afterAll(() => app.close());

  (databaseStateBackend() ? describe.skip : describe)('on BullMQ', () => {
    it.each(Object.values(JobQueue))('runs no worker on the %s queue', async (name) => {
      await expect(getQueue(app, name).getWorkers()).resolves.toEqual([]);
    });

    it('registers no repeatable job schedules', async () => {
      await expect(getQueue(app, JobQueue.MAINTENANCE).getJobSchedulersCount()).resolves.toBe(0);
    });
  });

  (databaseStateBackend() ? describe : describe.skip)('on the database queue (STATE_BACKEND=database)', () => {
    it('has no job runner to claim jobs and no scheduler to add schedules', () => {
      expect(() => app.get(DatabaseJobRunner)).toThrow();
      expect(() => app.get(MaintenanceScheduler)).toThrow();
    });
  });
});
