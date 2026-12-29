import { INestApplication } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import { createTestApp } from '../helpers/app.helper';
import * as request from 'supertest';
import { gqlRequest } from '../helpers/graphql.helper';
import { stateProbe } from '../helpers/shared-state.helper';
import { RateLimitStorage, THROTTLE_KEY_PREFIX } from '../../src/commons/throttler/rate-limit-storage';

const FORGOT_PASSWORD = `mutation ($input: ForgotPasswordInput!) { forgotPassword(input: $input) }`;
const SIGN_IN = `mutation ($input: SignInInput!) { signIn(input: $input) { accessToken } }`;
const SIGN_UP = `mutation ($input: SignUpInput!) { signUp(input: $input) { accessToken } }`;

const deleteThrottleKeys = (app: INestApplication) => stateProbe(app).deletePrefix(`${THROTTLE_KEY_PREFIX}:`);

// The storage's own cases, Redis and database alike, are in shared-state.e2e-spec.ts. Here the apps count with the
// storage of the run's STATE_BACKEND: Redis, or StateEntry rows with database.

describe('Throttle limits shared across API instances (e2e)', () => {
  let first: INestApplication;
  let second: INestApplication;

  const withSharedThrottling = () =>
    createTestApp((builder) =>
      builder.overrideProvider(ThrottlerStorage).useFactory({
        factory: (storage: RateLimitStorage) => storage,
        inject: [RateLimitStorage],
      }),
    );

  beforeAll(async () => {
    ({ app: first } = await withSharedThrottling());
    ({ app: second } = await withSharedThrottling());
    await deleteThrottleKeys(first);
  });

  afterAll(async () => {
    await deleteThrottleKeys(first);
    await Promise.all([first.close(), second.close()]);
  });

  it('refuses the 21st forgotPassword from one client even when the requests hit different instances', async () => {
    const send = (app: INestApplication) =>
      gqlRequest(app, FORGOT_PASSWORD, { input: { email: `nobody-${randomUUID()}@example.com` } });

    // 20 an hour per address (UAT-116), alternating instances so only a shared count refuses the next.
    for (let i = 0; i < 20; i++) {
      const app = i % 2 === 0 ? first : second;
      const res = await send(app).expect(200);
      expect(res.body.errors).toBeUndefined();
      expect(res.body.data.forgotPassword).toBe(true);
    }

    const refused = await send(second);
    expect(refused.body.data?.forgotPassword ?? null).toBeNull();
    expect(refused.body.errors?.[0]?.message).toMatch(/^Too many requests: try again in \d+ seconds$/);
    expect(refused.body.errors?.[0]?.extensions).toMatchObject({
      code: 'TOO_MANY_REQUESTS',
      reason: 'RATE_LIMITED',
      retryAfterSeconds: expect.any(Number),
    });
    expect(refused.body.errors[0].extensions.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('counts sign-in, sign-up and forgotPassword in separate buckets per IP, 20 sign-ins a minute', async () => {
    await deleteThrottleKeys(first);
    const signIn = () =>
      gqlRequest(first, SIGN_IN, { input: { email: `nobody-${randomUUID()}@example.com`, password: 'Wrong-pass1!' } });
    for (let i = 0; i < 20; i++) {
      const res = await signIn();
      expect(res.body.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
    }
    const refused = await signIn();
    expect(refused.body.errors?.[0]?.extensions).toMatchObject({ code: 'TOO_MANY_REQUESTS', reason: 'RATE_LIMITED' });

    const signUp = await gqlRequest(first, SIGN_UP, {
      input: { name: 'Ama', email: `new-${randomUUID()}@example.com`, password: 'Str0ng-Passw0rd!' },
    });
    expect(signUp.body.errors).toBeUndefined();
    const forgot = await gqlRequest(first, FORGOT_PASSWORD, { input: { email: `x-${randomUUID()}@example.com` } });
    expect(forgot.body.errors).toBeUndefined();
  });

  it('answers a throttled REST call with 429, Retry-After and the reason', async () => {
    await deleteThrottleKeys(first);
    // 5 a minute per guest order (UAT-116); an incomplete body is still counted, then refused by validation.
    const send = () =>
      request(first.getHttpServer()).post('/payment/guest/initialize').send({ orderAccessToken: 'not-a-token' });
    for (let i = 0; i < 5; i++) await send().expect(400);

    const refused = await send().expect(429);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    expect(refused.body).toMatchObject({
      statusCode: 429,
      reason: 'RATE_LIMITED',
      retryAfterSeconds: Number(refused.headers['retry-after']),
    });
  });
});
