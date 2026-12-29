import { INestApplication, INestApplicationContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { setTimeout as sleep } from 'node:timers/promises';
import * as request from 'supertest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { CloudinaryService } from '../../src/commons/cloudinary.service';
import { LoggerService } from '../../src/commons/logger.service';
import { DEV_OUTBOX_KEY } from '../../src/notifications/dev-outbox/dev-outbox';
import { createTestApp } from '../helpers/app.helper';
import { databaseStateBackend, StateProbe, stateProbe } from '../helpers/shared-state.helper';
import { clearQueues, createTestWorker } from '../helpers/worker.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { getAuthHeader, signInAdmin, signInSuperAdmin, signInUser } from '../helpers/auth.helper';
import { resetDb, seedMinimal } from '../helpers/db.helper';

const PHONE = '+233244777111';
const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

interface GqlResult {
  data?: Record<string, any>;
  errors?: { message: string; extensions: { code: string; reason?: string } }[];
}

async function waitFor<T>(read: () => Promise<T | undefined>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error('Timed out waiting for the condition');
    await sleep(100);
  }
}

// UAT-011: with no SMS, email or image provider configured (as on a developer machine and in .env.test), phone
// verification and uploads still work end to end: the SMS lands in the dev outbox, the upload returns a placeholder.
// The dev outbox is a Redis list: with STATE_BACKEND=database it is off (ADR-0019 rule 4).
describe('Dev providers: dev outbox and image upload stub (P10-T.1, e2e)', () => {
  let app: INestApplication;
  let worker: INestApplicationContext;
  let prisma: PrismaService;
  let state: StateProbe;
  let userToken: string;
  let ownerToken: string;

  const gql = async (query: string, token: string, variables?: Record<string, unknown>): Promise<GqlResult> =>
    (await gqlRequest(app, query, variables, token).expect(200)).body;
  const outboxFor = (to: string, token = ownerToken) =>
    gql(
      `query ($to: String) { devOutbox(to: $to, first: 5) {
        id notificationId channel template to subject text capturedAt } }`,
      token,
      { to },
    );

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp((builder) =>
      builder.overrideProvider(CloudinaryService).useFactory({
        inject: [LoggerService, ConfigService],
        factory: (logger: LoggerService, config: ConfigService) =>
          new CloudinaryService(logger, {
            get: (key: string) => (key.startsWith('CLOUDINARY_') ? undefined : config.get(key)),
          } as ConfigService),
      }),
    ));
    worker = await createTestWorker();
    state = stateProbe(app);
    await clearQueues(worker);
    await state.delete([DEV_OUTBOX_KEY]);
    await state.deletePrefix('otp:');
    await resetDb(prisma);
    await seedMinimal(prisma);
    userToken = await signInUser(app);
    ownerToken = await signInSuperAdmin(app);
  });

  afterAll(async () => {
    await clearQueues(worker);
    await state.delete([DEV_OUTBOX_KEY]);
    await resetDb(prisma);
    await worker.close();
    await app.close();
  });

  const requestPhoneCode = async () => {
    const profile = await gql(
      'mutation ($input: UpdateUserInput!) { updateMyProfile(updateMyProfileInput: $input) { id } }',
      userToken,
      { input: { phoneNumber: PHONE } },
    );
    expect(profile.errors).toBeUndefined();
    const requested = await gql('mutation { requestPhoneVerification { phoneLast3 } }', userToken);
    expect(requested.errors).toBeUndefined();
  };

  (databaseStateBackend() ? it.skip : it)('verifies a phone with the code read from the dev outbox', async () => {
    await requestPhoneCode();

    const message = await waitFor(async () => {
      const result = await outboxFor(PHONE);
      expect(result.errors).toBeUndefined();
      return result.data!.devOutbox[0] as Record<string, string> | undefined;
    });
    expect(message).toMatchObject({ channel: 'SMS', template: 'account.phone_otp', to: PHONE, subject: null });
    const code = /^(\d{6}) is your verification code/.exec(message.text)![1];
    // The dispatcher captures the message before it marks the row, so the row may still be QUEUED for a moment.
    const row = await waitFor(async () => {
      const found = await prisma.notification.findUniqueOrThrow({ where: { id: message.notificationId } });
      return found.status === 'QUEUED' ? undefined : found;
    });
    expect(row).toMatchObject({ status: 'SKIPPED', errorCode: 'NOT_CONFIGURED' });

    const verified = await gql(`mutation { verifyPhone(input: { code: "${code}" }) { phoneVerified } }`, userToken);

    expect(verified.errors).toBeUndefined();
    expect(verified.data!.verifyPhone.phoneVerified).toBe(true);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: 'seed_user' } })).toMatchObject({
      phoneVerifiedNumber: PHONE,
    });
  });

  (databaseStateBackend() ? it : it.skip)(
    'keeps no message without Redis: the SMS is only marked SKIPPED and the outbox is refused (STATE_BACKEND=database)',
    async () => {
      await requestPhoneCode();
      const row = await waitFor(async () => {
        const found = await prisma.notification.findFirst({ where: { templateKey: 'account.phone_otp' } });
        return found !== null && found.status !== 'QUEUED' ? found : undefined;
      });
      expect(row).toMatchObject({ channel: 'SMS', status: 'SKIPPED', errorCode: 'NOT_CONFIGURED' });

      const refused = await outboxFor(PHONE);

      expect(refused.data).toBeNull();
      expect(refused.errors![0]).toMatchObject({
        message: 'The dev outbox needs Redis, so it is off with STATE_BACKEND=database',
        extensions: { code: 'FORBIDDEN', reason: 'DEV_OUTBOX_DISABLED' },
      });
    },
  );

  it('lets only holders of jobs.manage read the dev outbox', async () => {
    const result = await outboxFor(PHONE, userToken);

    expect(result.data).toBeNull();
    expect(result.errors![0].extensions.code).toBe('FORBIDDEN');
  });

  it('accepts an image upload without Cloudinary and returns a placeholder URL', async () => {
    const res = await request(app.getHttpServer())
      .post('/upload/single-image')
      .set(getAuthHeader(await signInAdmin(app)))
      .attach('file', ONE_PIXEL_PNG, 'pixel.png')
      .expect(201);

    expect(res.body.public_id).toMatch(/^ecommerce\/dev-[0-9a-f-]{36}$/);
    expect(res.body.url).toBe(`https://dev-image-stub.invalid/${res.body.public_id}.png`);
  });
});
