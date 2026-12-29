import '../helpers/database-state-backend';
import { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Express } from 'express';
import { setTimeout as sleep } from 'node:timers/promises';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ExpiringKeys } from '../../src/shared-state/expiring-keys';
import { DatabaseExpiringKeys } from '../../src/shared-state/database/database-expiring-keys';
import { StateEntriesRepository } from '../../src/shared-state/database/state-entries.repository';
import { StatePurgeTask } from '../../src/shared-state/state-purge.task';
import { AttemptCounter } from '../../src/iam/attempts/attempt-counter';
import { DatabaseAttemptCounter } from '../../src/iam/attempts/database-attempt-counter';
import { PhoneOtpStore } from '../../src/phone-verification/phone-otp.store';
import { DatabasePhoneOtpStore } from '../../src/phone-verification/database-phone-otp.store';
import { DeliveryCodeStore } from '../../src/delivery/code/delivery-code-store';
import { DatabaseDeliveryCodeStore } from '../../src/delivery/code/database-delivery-code-store';
import { NotificationsProcessor } from '../../src/notifications/notifications.processor';
import { NotificationSender } from '../../src/notifications/notification-sender';
import { QueueJob } from '../../src/jobs/background-jobs';
import { createTestApp } from '../helpers/app.helper';
import { clearQueues, createTestWorker } from '../helpers/worker.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { resetDb, seedMinimal } from '../helpers/db.helper';

const SIGN_IN = 'mutation S($input: SignInInput!) { signIn(input: $input) { accessToken refreshToken } }';
const PROFILE = '{ userProfile { id } }';
const DAY = 24 * 60 * 60 * 1000;

/** The session id an access token carries. */
const sessionOf = (accessToken: string): string =>
  (JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString()) as { sid: string }).sid;

/**
 * What only the database backend has (P12-R.2): the stores it binds, one read per session check, rows keyed by hashes,
 * the sent markers of notification jobs and the purge of expired rows. The cases shared with Redis run in
 * shared-state.e2e-spec.ts and in the feature suites, which the suite runs again with STATE_BACKEND=database.
 */
describe('Security state in the database, STATE_BACKEND=database (e2e)', () => {
  let app: INestApplication;
  let worker: INestApplicationContext;
  let prisma: PrismaService;

  const signIn = (email: string, password: string, ip = '198.51.100.7') =>
    gqlRequest(app, SIGN_IN, { input: { email, password } }).set('X-Forwarded-For', ip).expect(200);

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    // As main.ts with the default TRUST_PROXY: the client address comes from X-Forwarded-For set by a loopback proxy.
    (app.getHttpAdapter().getInstance() as Express).set('trust proxy', 'loopback');
    worker = await createTestWorker();
    await clearQueues(app);
    await resetDb(prisma);
    await seedMinimal(prisma);
    await prisma.stateEntry.deleteMany();
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await worker.close();
    await clearQueues(app);
    await prisma.stateEntry.deleteMany();
    await resetDb(prisma);
    await app.close();
  });

  it('binds the database stores in the API and the worker', () => {
    for (const context of [app, worker]) {
      expect(context.get(ExpiringKeys)).toBeInstanceOf(DatabaseExpiringKeys);
      expect(context.get(AttemptCounter)).toBeInstanceOf(DatabaseAttemptCounter);
      expect(context.get(PhoneOtpStore)).toBeInstanceOf(DatabasePhoneOtpStore);
      expect(context.get(DeliveryCodeStore)).toBeInstanceOf(DatabaseDeliveryCodeStore);
    }
  });

  it('checks a session with one read of the state, and refuses its token at once after sign-out', async () => {
    const tokens = (await signIn('user@example.com', 'User@123')).body.data.signIn;
    const sessionId = sessionOf(tokens.accessToken);
    const reads = jest.spyOn(app.get(StateEntriesRepository), 'live');

    expect((await gqlRequest(app, PROFILE, undefined, tokens.accessToken).expect(200)).body.errors).toBeUndefined();
    expect(reads.mock.calls.map(([keys]) => keys)).toEqual([
      ['auth:session-generation:seed_user', `auth:session-revoked:${sessionId}`],
    ]);

    const signOut = `mutation { signOut(input: { refreshToken: "${tokens.refreshToken}" }) }`;
    expect((await gqlRequest(app, signOut, undefined, tokens.accessToken).expect(200)).body.data.signOut).toBe(true);
    const refused = await gqlRequest(app, PROFILE, undefined, tokens.accessToken).expect(200);
    expect(refused.body.errors[0].extensions.code).toBe('UNAUTHENTICATED');
    const revoked = await prisma.stateEntry.findUniqueOrThrow({ where: { key: `auth:session-revoked:${sessionId}` } });
    // As long as an access token lives (JWT_ACCESS_TOKEN_TTL, an hour by default).
    expect(revoked.expiresAt!.getTime() - Date.now()).toBeGreaterThan(55 * 60 * 1000);
  });

  it('keys sign-in failures, gates and known networks by hashes: no email or address in any row', async () => {
    for (let i = 0; i < 3; i++) await signIn('user@example.com', 'Wrong@123', '203.0.113.77');
    await signIn('user@example.com', 'User@123', '203.0.113.78');

    const rows = await prisma.stateEntry.findMany();
    expect(rows.map(({ key }) => key.replace(/[0-9a-f]{64}$/, '<sha256>'))).toEqual(
      expect.arrayContaining([
        'auth:attempts:sign-in:<sha256>',
        'auth:attempts:sign-in-account:<sha256>',
        'auth:sign-in-known-network:<sha256>',
      ]),
    );
    const stored = JSON.stringify(rows);
    for (const raw of ['user@example.com', '203.0.113.77', '203.0.113.78']) expect(stored).not.toContain(raw);
  });

  it('sends a notification job once, its sent marker kept 30 days', async () => {
    const send = jest.spyOn(worker.get(NotificationSender), 'send').mockResolvedValue(undefined);
    const job: QueueJob = {
      id: 'evt-sent-once',
      name: 'order.placed.v1',
      data: { eventId: 'evt-sent-once', aggregateId: 'order_x', payload: { orderId: 'order_x' } },
      queueName: 'notifications',
      attemptsMade: 0,
      opts: { attempts: 6 },
      timestamp: Date.now(),
    };

    await worker.get(NotificationsProcessor).process(job);
    await worker.get(NotificationsProcessor).process({ ...job, attemptsMade: 1 });

    expect(send).toHaveBeenCalledTimes(1);
    const marker = await prisma.stateEntry.findUniqueOrThrow({ where: { key: 'notifications:sent:evt-sent-once' } });
    expect(marker.expiresAt!.getTime() - Date.now()).toBeGreaterThan(30 * DAY - 60_000);
  });

  it('purges the expired rows only, keeping live ones and generations that never expire', async () => {
    const now = Date.now();
    await prisma.stateEntry.createMany({
      data: [
        { key: 'test:purge:expired', value: '1', expiresAt: new Date(now - 1_000) },
        { key: 'test:purge:placeholder', value: '', expiresAt: new Date(0) },
        { key: 'test:purge:live', value: '1', expiresAt: new Date(now + 60_000) },
        { key: 'test:purge:generation', value: '3', expiresAt: null },
      ],
    });

    expect(await worker.get(StatePurgeTask).purge()).toBeGreaterThanOrEqual(2);

    const left = await prisma.stateEntry.findMany({
      where: { key: { startsWith: 'test:purge:' } },
      orderBy: { key: 'asc' },
    });
    expect(left.map(({ key }) => key)).toEqual(['test:purge:generation', 'test:purge:live']);
    expect(await prisma.stateEntry.count({ where: { expiresAt: { lt: new Date() } } })).toBe(0);
  });

  it('skips an expired row a step holds instead of waiting for it, and takes it on the next run', async () => {
    const past = new Date(Date.now() - 1_000);
    const held = 'test:purge-held:a';
    await prisma.stateEntry.createMany({
      data: [
        { key: held, value: '1', expiresAt: past },
        { key: 'test:purge-held:b', value: '1', expiresAt: past },
      ],
    });
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let holding!: () => void;
    const rowHeld = new Promise<void>((resolve) => (holding = resolve));
    const step = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "key" FROM "StateEntry" WHERE "key" = ${held} FOR UPDATE`;
        holding();
        await released;
      },
      { timeout: 60_000 },
    );
    await rowHeld;

    const purge = worker.get(StatePurgeTask).purge();
    try {
      await expect(Promise.race([purge.then(() => 'purged'), sleep(5_000).then(() => 'waited')])).resolves.toBe(
        'purged',
      );
    } finally {
      release();
      await step;
      // A purge that waited may have outlived its transaction; the assertion above already says it waited.
      await purge.catch(() => undefined);
    }
    const left = await prisma.stateEntry.findMany({ where: { key: { startsWith: 'test:purge-held:' } } });
    expect(left.map(({ key }) => key)).toEqual([held]);

    await worker.get(StatePurgeTask).purge();
    expect(await prisma.stateEntry.count({ where: { key: { startsWith: 'test:purge-held:' } } })).toBe(0);
  });
});
