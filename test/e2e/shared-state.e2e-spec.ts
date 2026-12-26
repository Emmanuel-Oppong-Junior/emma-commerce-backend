import { INestApplication } from '@nestjs/common';
import { Redis } from 'ioredis';
import { randomInt, randomUUID } from 'node:crypto';
import { PrismaService } from '../../src/prisma/prisma.service';
import { REDIS_CLIENT } from '../../src/redis/redis.module';
import { ExpiringKeys } from '../../src/shared-state/expiring-keys';
import { RedisExpiringKeys } from '../../src/shared-state/redis-expiring-keys';
import { DatabaseExpiringKeys } from '../../src/shared-state/database/database-expiring-keys';
import { StateEntriesRepository } from '../../src/shared-state/database/state-entries.repository';
import { AttemptCounter, RedisAttemptCounter } from '../../src/iam/attempts/attempt-counter';
import { DatabaseAttemptCounter } from '../../src/iam/attempts/database-attempt-counter';
import { attemptKey, SIGN_IN_ATTEMPTS } from '../../src/iam/attempts/attempt-limits';
import { PhoneOtpStore, RedisPhoneOtpStore } from '../../src/phone-verification/phone-otp.store';
import { DatabasePhoneOtpStore } from '../../src/phone-verification/database-phone-otp.store';
import { OtpLimit, otpKeys } from '../../src/phone-verification/phone-otp';
import { DeliveryCodeStore, RedisDeliveryCodeStore } from '../../src/delivery/code/delivery-code-store';
import { DatabaseDeliveryCodeStore } from '../../src/delivery/code/database-delivery-code-store';
import { deliveryCodeKey } from '../../src/delivery/code/delivery-code';
import { createTestApp } from '../helpers/app.helper';
import { databaseStateProbe, redisStateProbe, StateProbe } from '../helpers/shared-state.helper';

interface Backend {
  keys: ExpiringKeys;
  attempts: AttemptCounter;
  otp: PhoneOtpStore;
  deliveryCodes: DeliveryCodeStore;
  probe: StateProbe;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** The key's time left is its lifetime, less the few ms the test took to read it. */
function expectLifetime(msLeft: number, lifetimeMs: number): void {
  expect(msLeft).toBeGreaterThan(lifetimeMs - 5_000);
  expect(msLeft).toBeLessThanOrEqual(lifetimeMs);
}

/** A refusal waits out the rest of a window that just started. */
function expectWait(refusal: object, windowMs: number): void {
  const { retryAfterSeconds } = refusal as { retryAfterSeconds?: number };
  expect(retryAfterSeconds).toBeGreaterThan(windowMs / 1000 - 5);
  expect(retryAfterSeconds).toBeLessThanOrEqual(windowMs / 1000);
}

/** A phone number no other case or earlier run used, so its daily cap starts from nothing. */
const uniquePhone = () => `+233244${randomInt(100_000, 1_000_000)}`;

/**
 * The same cases against both implementations of each shared-state port (ADR-0019 rule 4): Redis, and StateEntry rows
 * on the test database. Concurrent calls check what the Redis scripts made atomic stays atomic in the database.
 */
describe('Shared state, Redis and database alike (e2e, P12-R.2)', () => {
  let app: INestApplication;
  const backends = new Map<string, Backend>();

  beforeAll(async () => {
    ({ app } = await createTestApp());
    const redis = app.get<Redis>(REDIS_CLIENT);
    const prisma = app.get(PrismaService);
    const entries = new StateEntriesRepository(prisma);
    backends.set('Redis', {
      keys: new RedisExpiringKeys(redis),
      attempts: new RedisAttemptCounter(redis),
      otp: new RedisPhoneOtpStore(redis),
      deliveryCodes: new RedisDeliveryCodeStore(redis),
      probe: redisStateProbe(redis),
    });
    backends.set('the database', {
      keys: new DatabaseExpiringKeys(entries),
      attempts: new DatabaseAttemptCounter(entries),
      otp: new DatabasePhoneOtpStore(entries),
      deliveryCodes: new DatabaseDeliveryCodeStore(entries),
      probe: databaseStateProbe(prisma),
    });
  });

  afterAll(() => app.close());

  describe.each(['Redis', 'the database'])('in %s', (name) => {
    let backend: Backend;
    /** A key or subject no other case (or earlier run) uses. */
    const unique = (label: string) => `${label}-${randomUUID()}`;

    beforeEach(() => {
      backend = backends.get(name)!;
    });

    describe('expiring keys', () => {
      it('keeps a value for its time and forgets it after (SET PX, GET, EXISTS, PTTL)', async () => {
        const { keys, probe } = backend;
        const key = unique('test:value');

        await keys.set(key, 'first', MINUTE);
        expect(await keys.get(key)).toBe('first');
        expect(await keys.exists(key)).toBe(true);
        expectLifetime(await keys.msLeft(key), MINUTE);
        await keys.set(key, 'second', 2 * MINUTE);
        expect(await keys.get(key)).toBe('second');
        expectLifetime(await keys.msLeft(key), 2 * MINUTE);

        await probe.expire(key);

        expect(await keys.get(key)).toBeNull();
        expect(await keys.exists(key)).toBe(false);
        expect(await keys.msLeft(key)).toBe(0);
      });

      it('reads several keys at once, null for the absent and the expired (MGET)', async () => {
        const { keys, probe } = backend;
        const [live, expired, absent] = ['live', 'expired', 'absent'].map((label) => unique(`test:${label}`));
        await keys.set(live, '1', MINUTE);
        await keys.set(expired, '2', MINUTE);
        await probe.expire(expired);

        expect(await keys.getMany([live, expired, absent])).toEqual(['1', null, null]);
      });

      it('gives a key to exactly one of many concurrent callers, and again once its time is up (SET NX PX)', async () => {
        const { keys, probe } = backend;
        const key = unique('test:claim');

        const claims = await Promise.all(Array.from({ length: 10 }, (_, i) => keys.setIfAbsent(key, `w${i}`, MINUTE)));

        expect(claims.filter(Boolean)).toHaveLength(1);
        expect(await keys.get(key)).toBe(`w${claims.indexOf(true)}`);
        await probe.expire(key);
        expect(await keys.setIfAbsent(key, 'again', MINUTE)).toBe(true);
        expect(await keys.get(key)).toBe('again');
      });

      it('counts concurrent hits exactly, in a window that starts at the first and then starts again', async () => {
        const { keys, probe } = backend;
        const key = unique('test:counter');

        const counts = await Promise.all(Array.from({ length: 20 }, () => keys.increment([{ key, windowMs: MINUTE }])));

        expect(counts.map(([count]) => count).sort((a, b) => a - b)).toEqual(
          Array.from({ length: 20 }, (_, i) => i + 1),
        );
        expectLifetime(await keys.msLeft(key), MINUTE);
        await probe.expire(key);
        expect(await keys.increment([{ key, windowMs: MINUTE }])).toEqual([1]);
      });

      it('counts several counters in one step; a counter without a window never expires', async () => {
        const { keys, probe } = backend;
        const [windowed, forever] = [unique('test:windowed'), unique('test:generation')];
        const step = () => keys.increment([{ key: windowed, windowMs: DAY }, { key: forever }]);

        expect(await step()).toEqual([1, 1]);
        expect(await step()).toEqual([2, 2]);
        expectLifetime(await probe.msLeft(windowed), DAY);
        expect(await probe.msLeft(forever)).toBe(-1);
        expect(await keys.getMany([windowed, forever])).toEqual(['2', '2']);
      });
    });

    describe('attempt counters', () => {
      it('allows five passwords, refuses the sixth for the rest of the cooldown, then counts afresh', async () => {
        const { attempts, probe } = backend;
        const subject = unique('ama@example.com');

        for (const attemptsLeft of [4, 3, 2, 1, 0]) {
          expect(await attempts.attempt(SIGN_IN_ATTEMPTS, subject)).toEqual({ allowed: true, attemptsLeft });
        }
        const refused = await attempts.attempt(SIGN_IN_ATTEMPTS, subject);
        expect(refused).toEqual({ allowed: false, retryAfterSeconds: expect.any(Number) });
        expectWait(refused, 15 * MINUTE);
        expect(await attempts.count(SIGN_IN_ATTEMPTS, subject)).toBe(6);
        expectLifetime(await probe.msLeft(attemptKey(SIGN_IN_ATTEMPTS, subject)), 15 * MINUTE);

        await probe.expire(attemptKey(SIGN_IN_ATTEMPTS, subject));
        expect(await attempts.attempt(SIGN_IN_ATTEMPTS, subject)).toEqual({ allowed: true, attemptsLeft: 4 });
        await attempts.clear(SIGN_IN_ATTEMPTS, subject);
        expect(await attempts.count(SIGN_IN_ATTEMPTS, subject)).toBe(0);
      });

      it('lets exactly five of many concurrent guesses through', async () => {
        const { attempts } = backend;
        const subject = unique('guesser@example.com');

        const outcomes = await Promise.all(
          Array.from({ length: 12 }, () => attempts.attempt(SIGN_IN_ATTEMPTS, subject)),
        );

        expect(outcomes.filter(({ allowed }) => allowed)).toHaveLength(5);
        expect(await attempts.count(SIGN_IN_ATTEMPTS, subject)).toBe(12);
      });
    });

    describe('phone codes', () => {
      it('stores a code for 10 minutes, refuses another for 60 s, and counts the day, under digests only', async () => {
        const { otp, probe } = backend;
        const [user, phone] = [unique('user'), uniquePhone()];
        const keys = otpKeys(user, phone);

        expect(await otp.issue(user, phone, 'hash-1')).toEqual({ issued: true });
        const refused = await otp.issue(user, phone, 'hash-2');
        expect(refused).toEqual({ issued: false, limit: OtpLimit.COOLDOWN, retryAfterSeconds: expect.any(Number) });
        expectWait(refused, MINUTE);

        expectLifetime(await probe.msLeft(keys.code), 10 * MINUTE);
        expectLifetime(await probe.msLeft(keys.cooldown), MINUTE);
        expectLifetime(await probe.msLeft(keys.phoneDaily), DAY);
        expect(await probe.value(keys.phoneDaily)).toBe('1');
        for (const key of Object.values(keys)) expect(key).not.toContain(phone.slice(4));
      });

      it('matches a code once; counts wrong ones and deletes the code with the fifth', async () => {
        const { otp } = backend;
        const [matched, guessed, phone] = [unique('user'), unique('user'), uniquePhone()];
        await otp.issue(matched, phone, 'right');
        await otp.issue(guessed, phone, 'right');

        expect(await otp.verify(matched, phone, 'right')).toEqual({ result: 'MATCH' });
        expect(await otp.verify(matched, phone, 'right')).toEqual({ result: 'NO_CODE' });
        for (const attemptsLeft of [4, 3, 2, 1]) {
          expect(await otp.verify(guessed, phone, 'wrong')).toEqual({ result: 'MISMATCH', attemptsLeft });
        }
        expect(await otp.verify(guessed, phone, 'wrong')).toEqual({ result: 'ATTEMPTS_EXCEEDED' });
        expect(await otp.verify(guessed, phone, 'right')).toEqual({ result: 'NO_CODE' });
      });

      it('refuses an expired code', async () => {
        const { otp, probe } = backend;
        const [user, phone] = [unique('user'), uniquePhone()];
        await otp.issue(user, phone, 'right');

        await probe.expire(otpKeys(user, phone).code);

        expect(await otp.verify(user, phone, 'right')).toEqual({ result: 'NO_CODE' });
      });

      it('caps a phone at 5 codes a day across accounts, and an account at 10 across phones', async () => {
        const { otp } = backend;
        const phone = uniquePhone();
        for (let i = 0; i < 5; i++) expect(await otp.issue(unique('user'), phone, 'h')).toEqual({ issued: true });
        const capped = await otp.issue(unique('user'), phone, 'h');
        expect(capped).toEqual({ issued: false, limit: OtpLimit.PHONE_DAILY, retryAfterSeconds: expect.any(Number) });
        expectWait(capped, DAY);

        const user = unique('user');
        for (let i = 0; i < 10; i++) expect(await otp.issue(user, uniquePhone(), 'h')).toEqual({ issued: true });
        expect(await otp.issue(user, uniquePhone(), 'h')).toMatchObject({
          issued: false,
          limit: OtpLimit.ACCOUNT_DAILY,
        });
      });

      it('issues one code of many concurrent requests, counting it once', async () => {
        const { otp, probe } = backend;
        const [user, phone] = [unique('user'), uniquePhone()];

        const outcomes = await Promise.all(Array.from({ length: 6 }, (_, i) => otp.issue(user, phone, `hash-${i}`)));

        expect(outcomes.filter(({ issued }) => issued)).toHaveLength(1);
        expect(await probe.value(otpKeys(user, phone).accountDaily)).toBe('1');
      });
    });

    describe('delivery codes', () => {
      const FIRST = '1766743200000';
      const SECOND = '1766746800000';

      it('matches the code of its dispatch and keeps it for 7 days; another dispatch or shipment is not issued', async () => {
        const { deliveryCodes, probe } = backend;
        const shipment = unique('ship');
        await deliveryCodes.issue(shipment, FIRST, 'right');

        expect(await deliveryCodes.check(shipment, FIRST, 'right')).toEqual({ result: 'MATCH' });
        expect(await deliveryCodes.check(shipment, FIRST, 'right')).toEqual({ result: 'MATCH' });
        expect(await deliveryCodes.check(shipment, SECOND, 'right')).toEqual({ result: 'NOT_ISSUED' });
        expect(await deliveryCodes.check(unique('ship'), FIRST, 'right')).toEqual({ result: 'NOT_ISSUED' });
        expectLifetime(await probe.msLeft(deliveryCodeKey(shipment)), 7 * DAY);

        await probe.expire(deliveryCodeKey(shipment));
        expect(await deliveryCodes.check(shipment, FIRST, 'right')).toEqual({ result: 'NOT_ISSUED' });
      });

      it('locks after five wrong entries, concurrent or not, until the next dispatch; a retried issue keeps the lock', async () => {
        const { deliveryCodes } = backend;
        const shipment = unique('ship');
        await deliveryCodes.issue(shipment, FIRST, 'right');

        const checks = await Promise.all(
          Array.from({ length: 8 }, () => deliveryCodes.check(shipment, FIRST, 'wrong')),
        );

        const left = checks.flatMap((check) => (check.result === 'MISMATCH' ? [check.attemptsLeft] : []));
        expect(left.sort()).toEqual([1, 2, 3, 4]);
        expect(checks.filter(({ result }) => result === 'LOCKED')).toHaveLength(4);
        expect(await deliveryCodes.check(shipment, FIRST, 'right')).toEqual({ result: 'LOCKED' });
        await deliveryCodes.issue(shipment, FIRST, 'right');
        expect(await deliveryCodes.check(shipment, FIRST, 'right')).toEqual({ result: 'LOCKED' });

        await deliveryCodes.issue(shipment, SECOND, 'next');
        expect(await deliveryCodes.check(shipment, SECOND, 'next')).toEqual({ result: 'MATCH' });
        expect(await deliveryCodes.check(shipment, FIRST, 'right')).toEqual({ result: 'NOT_ISSUED' });
      });
    });
  });
});
