import { INestApplication, INestApplicationContext } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import { SENT_MARKER_PREFIX } from '../../src/notifications/notifications.processor';
import { PrismaService } from '../../src/prisma/prisma.service';
import { EmailService } from '../../src/notifications/email/email.service';
import { JobQueue } from '../../src/jobs/job-queues';
import { BackgroundJobs } from '../../src/jobs/background-jobs';
import { createTestApp } from '../helpers/app.helper';
import { clearQueues, createTestWorker, findJob, jobState } from '../helpers/worker.helper';
import { stateProbe } from '../helpers/shared-state.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { signInAdmin, signInSuperAdmin } from '../helpers/auth.helper';
import { resetDb, seedMinimal } from '../helpers/db.helper';

const FAILED_JOBS = `query ($queue: JobQueue!) {
  failedJobs(queue: $queue) { queue id name attemptsMade maxAttempts failedReason createdAt failedAt }
}`;
const RETRY = `mutation ($queue: JobQueue!, $jobId: ID!) {
  retryFailedJob(queue: $queue, jobId: $jobId) { id name attemptsMade }
}`;
const DISMISS = `mutation ($queue: JobQueue!, $jobId: ID!) {
  dismissFailedJob(queue: $queue, jobId: $jobId) { id name attemptsMade }
}`;

async function waitUntil(condition: () => Promise<boolean>, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for the condition');
    await sleep(100);
  }
}

describe('Failed background jobs (e2e)', () => {
  let app: INestApplication;
  let worker: INestApplicationContext;
  let prisma: PrismaService;
  let superAdminToken: string;
  let adminToken: string;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    // What an earlier suite in the same run leaves behind; clearQueues must not let it skip this suite's jobs.
    for (const id of ['1', '2', '3']) await stateProbe(app).set(`${SENT_MARKER_PREFIX}:${id}`, '1', 600_000);
    await clearQueues(app);
    worker = await createTestWorker();
    await resetDb(prisma);
    await seedMinimal(prisma);
    superAdminToken = await signInSuperAdmin(app);
    adminToken = await signInAdmin(app);
  });

  afterAll(async () => {
    await clearQueues(app);
    await worker.close();
    await resetDb(prisma);
    await app.close();
  });

  it('lists a job that spent its attempts, without PII, and runs it again on retry', async () => {
    const sends = jest
      .spyOn(worker.get(EmailService), 'send')
      .mockRejectedValueOnce(new Error('Email not delivered: Welcome | mailbox kwame.asante@gmail.com is full'))
      .mockResolvedValue({ messageId: 'em-1' });
    const jobId = await app
      .get(BackgroundJobs)
      .add(
        JobQueue.NOTIFICATIONS,
        'email.welcome.v1',
        { to: 'kwame.asante@gmail.com', name: 'Kwame', userId: 'seed_user' },
        { attempts: 1, removeOnComplete: false },
      );
    await waitUntil(async () => (await jobState(app, JobQueue.NOTIFICATIONS, jobId)) === 'failed');

    const listed = await gqlRequest(app, FAILED_JOBS, { queue: 'NOTIFICATIONS' }, superAdminToken).expect(200);

    expect(listed.body.errors).toBeUndefined();
    expect(listed.body.data.failedJobs).toEqual([
      expect.objectContaining({
        queue: 'NOTIFICATIONS',
        id: jobId,
        name: 'email.welcome.v1',
        attemptsMade: 1,
        maxAttempts: 1,
        failedReason: 'Email not delivered: Welcome | mailbox [email] is full',
      }),
    ]);
    expect(JSON.stringify(listed.body)).not.toContain('kwame.asante');

    const retried = await gqlRequest(app, RETRY, { queue: 'NOTIFICATIONS', jobId }, superAdminToken).expect(200);
    expect(retried.body.data.retryFailedJob).toEqual({ id: jobId, name: 'email.welcome.v1', attemptsMade: 1 });

    await waitUntil(async () => (await jobState(app, JobQueue.NOTIFICATIONS, jobId)) === 'completed');
    // The failure also alerts the jobs.manage holders (P11-A.2); only the welcome email's sends are counted here.
    const welcomeSends = sends.mock.calls.filter(([, content]) => !content.subject.startsWith('Background job failed'));
    expect(welcomeSends).toHaveLength(2);
    const audits = await prisma.auditLog.findMany({ where: { entity: 'FailedJob' }, orderBy: { createdAt: 'asc' } });
    expect(audits.filter((audit) => audit.entityId.startsWith('notifications'))).toEqual([
      expect.objectContaining({ action: 'VIEW', entityId: 'notifications', userId: 'seed_super_admin' }),
      expect.objectContaining({ action: 'RETRY', entityId: `notifications:${jobId}`, userId: 'seed_super_admin' }),
    ]);
  });

  it('alerts the jobs.manage holders once when jobs spend their attempts, and dismisses a failed job (UAT-124)', async () => {
    await stateProbe(app).delete(['jobs:failed-alert:maintenance']);
    const jobs = await Promise.all(
      ['first', 'second'].map((tag) =>
        app
          .get(BackgroundJobs)
          .add(JobQueue.MAINTENANCE, `no-such-task-${tag}`, {}, { attempts: 1, removeOnFail: false }),
      ),
    );
    await waitUntil(async () =>
      (await Promise.all(jobs.map((id) => jobState(app, JobQueue.MAINTENANCE, id)))).every(
        (state) => state === 'failed',
      ),
    );
    const alerts = () =>
      prisma.notification.findMany({
        where: { templateKey: 'staff.jobs_failed', dedupeKey: { startsWith: 'jobs-failed:maintenance:' } },
        select: { userId: true, channel: true },
        orderBy: { channel: 'asc' },
      });
    await waitUntil(async () => (await alerts()).length >= 2);
    await sleep(500);

    expect(await alerts()).toEqual([
      { userId: 'seed_super_admin', channel: 'EMAIL' },
      { userId: 'seed_super_admin', channel: 'IN_APP' },
    ]);

    const dismissed = await gqlRequest(app, DISMISS, { queue: 'MAINTENANCE', jobId: jobs[0] }, superAdminToken).expect(
      200,
    );
    expect(dismissed.body.errors).toBeUndefined();
    expect(dismissed.body.data.dismissFailedJob).toEqual({
      id: jobs[0],
      name: 'no-such-task-first',
      attemptsMade: 1,
    });
    expect(await findJob(app, JobQueue.MAINTENANCE, jobs[0])).toBeUndefined();
    expect(
      await prisma.auditLog.findFirst({ where: { entity: 'FailedJob', entityId: `maintenance:${jobs[0]}` } }),
    ).toMatchObject({ action: 'DISMISS', userId: 'seed_super_admin', details: { name: 'no-such-task-first' } });

    const again = await gqlRequest(app, DISMISS, { queue: 'MAINTENANCE', jobId: jobs[0] }, superAdminToken).expect(200);
    expect(again.body.errors[0].extensions.code).toBe('NOT_FOUND');
  });

  it('refuses to retry a job that is not failed', async () => {
    const res = await gqlRequest(app, RETRY, { queue: 'WEBHOOKS', jobId: 'no-such-job' }, superAdminToken).expect(200);

    expect(res.body.errors[0].extensions.code).toBe('NOT_FOUND');
  });

  it.each([
    ['an admin', () => adminToken, 'FORBIDDEN'],
    ['an anonymous caller', () => undefined, 'UNAUTHENTICATED'],
  ])('refuses the failed-job list, retry and dismiss to %s', async (_label, token, code) => {
    const list = await gqlRequest(app, FAILED_JOBS, { queue: 'NOTIFICATIONS' }, token()).expect(200);
    const retry = await gqlRequest(app, RETRY, { queue: 'NOTIFICATIONS', jobId: 'x' }, token()).expect(200);
    const dismiss = await gqlRequest(app, DISMISS, { queue: 'NOTIFICATIONS', jobId: 'x' }, token()).expect(200);

    expect(list.body.errors[0].extensions.code).toBe(code);
    expect(retry.body.errors[0].extensions.code).toBe(code);
    expect(dismiss.body.errors[0].extensions.code).toBe(code);
  });
});
