import { INestApplication } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { createTestApp } from '../helpers/app.helper';
import * as request from 'supertest';
import { gqlRequest } from '../helpers/graphql.helper';
import { REDIS_CLIENT } from '../../src/redis/redis.module';
import { RedisThrottlerStorage } from '../../src/commons/throttler/redis-throttler.storage';
import { THROTTLE_KEY_PREFIX } from '../../src/commons/throttler/rate-limit-storage';

const FORGOT_PASSWORD = `mutation ($input: ForgotPasswordInput!) { forgotPassword(input: $input) }`;
const SIGN_IN = `mutation ($input: SignInInput!) { signIn(input: $input) { accessToken } }`;
const SIGN_UP = `mutation ($input: SignUpInput!) { signUp(input: $input) { accessToken } }`;

async function deleteThrottleKeys(redis: Redis): Promise<void> {
  const keys = await redis.keys(`${THROTTLE_KEY_PREFIX}:*`);
  if (keys.length > 0) await redis.del(...keys);
}

describe('Redis throttler storage (e2e)', () => {
  let app: INestApplication;
  let storage: RedisThrottlerStorage;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    storage = new RedisThrottlerStorage(app.get<Redis>(REDIS_CLIENT));
  });

  afterAll(async () => {
    await app.close();
  });

  it('counts hits within the window and blocks the hit after the limit for the block duration', async () => {
    const key = randomUUID();
    const hits = [];
    for (let i = 0; i < 3; i++) hits.push(await storage.increment(key, 60_000, 2, 1_000, 'test'));

    expect(hits.map((hit) => [hit.totalHits, hit.isBlocked])).toEqual([
      [1, false],
      [2, false],
      [3, true],
    ]);
    expect(hits[0].timeToExpire).toBeGreaterThan(58);
    expect(hits[2].timeToBlockExpire).toBe(1);

    const whileBlocked = await storage.increment(key, 60_000, 2, 1_000, 'test');
    expect(whileBlocked).toMatchObject({ totalHits: 3, isBlocked: true });

    await sleep(1_100);
    await expect(storage.increment(key, 60_000, 2, 1_000, 'test')).resolves.toMatchObject({
      totalHits: 1,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
  });

  it('keeps separate counts per throttler name for the same key', async () => {
    const key = randomUUID();
    await storage.increment(key, 60_000, 1, 60_000, 'auth');

    await expect(storage.increment(key, 60_000, 1, 60_000, 'global')).resolves.toMatchObject({
      totalHits: 1,
      isBlocked: false,
    });
    await expect(storage.increment(key, 60_000, 1, 60_000, 'auth')).resolves.toMatchObject({ isBlocked: true });
  });

  it('starts a new window once the ttl has passed', async () => {
    const key = randomUUID();
    await storage.increment(key, 300, 5, 300, 'test');
    await storage.increment(key, 300, 5, 300, 'test');
    await sleep(400);

    await expect(storage.increment(key, 300, 5, 300, 'test')).resolves.toMatchObject({ totalHits: 1 });
  });
});

describe('Throttle limits shared across API instances (e2e)', () => {
  let first: INestApplication;
  let second: INestApplication;

  const withRedisThrottling = () =>
    createTestApp((builder) =>
      builder.overrideProvider(ThrottlerStorage).useFactory({
        factory: (redis: Redis) => new RedisThrottlerStorage(redis),
        inject: [REDIS_CLIENT],
      }),
    );

  beforeAll(async () => {
    ({ app: first } = await withRedisThrottling());
    ({ app: second } = await withRedisThrottling());
    await deleteThrottleKeys(first.get<Redis>(REDIS_CLIENT));
  });

  afterAll(async () => {
    await deleteThrottleKeys(first.get<Redis>(REDIS_CLIENT));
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
    await deleteThrottleKeys(first.get<Redis>(REDIS_CLIENT));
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
    await deleteThrottleKeys(first.get<Redis>(REDIS_CLIENT));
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
