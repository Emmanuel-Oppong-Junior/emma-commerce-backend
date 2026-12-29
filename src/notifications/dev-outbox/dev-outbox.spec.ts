import { ForbiddenException } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import {
  CapturedMessage,
  DEV_OUTBOX_CAPACITY,
  DEV_OUTBOX_KEY,
  DevOutbox,
  devOutboxEnabled,
  DisabledDevOutbox,
  RedisDevOutbox,
} from './dev-outbox';
import { DevOutboxModule } from './dev-outbox.module';

/** The list commands DevOutbox uses, in memory. */
function fakeRedis() {
  const lists = new Map<string, string[]>();
  const ttl = new Map<string, number>();
  const list = (key: string) => lists.get(key) ?? [];
  const redis = {
    multi: jest.fn(() => {
      const steps: (() => void)[] = [];
      const tx = {
        lpush: (key: string, value: string) => (steps.push(() => lists.set(key, [value, ...list(key)])), tx),
        ltrim: (key: string, start: number, stop: number) => (
          steps.push(() => lists.set(key, list(key).slice(start, stop + 1))),
          tx
        ),
        expire: (key: string, seconds: number) => (steps.push(() => ttl.set(key, seconds)), tx),
        exec: async () => steps.map((step) => (step(), [null, 'OK'])),
      };
      return tx;
    }),
    lrange: jest.fn(async (key: string, start: number, stop: number) => list(key).slice(start, stop + 1)),
  };
  return { redis, lists, ttl };
}

const configFor = (nodeEnv: string) => ({ get: () => nodeEnv }) as unknown as ConfigService;

const OTP: CapturedMessage = {
  notificationId: 'n1',
  channel: 'SMS',
  template: 'account.phone_otp',
  to: '+233244123456',
  subject: null,
  text: '482913 is your verification code.',
};

describe('devOutboxEnabled', () => {
  it.each([
    ['development', true],
    ['test', true],
    ['production', false],
  ])('NODE_ENV=%s → %s', (nodeEnv, enabled) => {
    expect(devOutboxEnabled(nodeEnv)).toBe(enabled);
  });
});

describe('RedisDevOutbox', () => {
  it('keeps messages outside production and lists them newest first, filtered by recipient', async () => {
    const { redis, ttl } = fakeRedis();
    const outbox = new RedisDevOutbox(redis as unknown as Redis, configFor('development'));

    await expect(outbox.capture(OTP, new Date('2026-12-15T10:00:00Z'))).resolves.toBe(true);
    await outbox.capture({ ...OTP, notificationId: 'n2', to: '+233244999999' });
    await outbox.capture({ ...OTP, notificationId: 'n3', text: '111222 is your verification code.' });

    const forPhone = await outbox.list({ to: '+233244123456', first: 10 });
    expect(forPhone.map((message) => message.notificationId)).toEqual(['n3', 'n1']);
    expect(forPhone[1]).toEqual({ ...OTP, id: expect.any(String), capturedAt: '2026-12-15T10:00:00.000Z' });
    expect(await outbox.list({ first: 1 })).toHaveLength(1);
    expect(ttl.get(DEV_OUTBOX_KEY)).toBe(7 * 24 * 60 * 60);
  });

  it(`keeps only the latest ${DEV_OUTBOX_CAPACITY}`, async () => {
    const { redis, lists } = fakeRedis();
    const outbox = new RedisDevOutbox(redis as unknown as Redis, configFor('test'));

    for (let i = 0; i <= DEV_OUTBOX_CAPACITY; i++) await outbox.capture({ ...OTP, notificationId: `n${i}` });

    expect(lists.get(DEV_OUTBOX_KEY)).toHaveLength(DEV_OUTBOX_CAPACITY);
    expect((await outbox.list({ first: 1 }))[0].notificationId).toBe(`n${DEV_OUTBOX_CAPACITY}`);
  });

  it('never writes in production', async () => {
    const { redis } = fakeRedis();
    const outbox = new RedisDevOutbox(redis as unknown as Redis, configFor('production'));

    await expect(outbox.capture(OTP)).resolves.toBe(false);

    expect(redis.multi).not.toHaveBeenCalled();
  });

  it('refuses to be read in production (FORBIDDEN + DEV_OUTBOX_DISABLED) without touching Redis', async () => {
    const { redis } = fakeRedis();
    const outbox = new RedisDevOutbox(redis as unknown as Redis, configFor('production'));

    const refusal = await outbox.list({ first: 20 }).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(ForbiddenException);
    expect((refusal as ForbiddenException).getResponse()).toMatchObject({
      extensions: { reason: 'DEV_OUTBOX_DISABLED' },
    });
    expect(redis.lrange).not.toHaveBeenCalled();
  });

  it('fails when Redis refuses the write, so the job retries', async () => {
    const { redis } = fakeRedis();
    const failingTx = {
      lpush: () => failingTx,
      ltrim: () => failingTx,
      expire: () => failingTx,
      exec: async () => [[new Error('OOM'), null]],
    };
    redis.multi.mockReturnValue(failingTx as never);
    const outbox = new RedisDevOutbox(redis as unknown as Redis, configFor('development'));

    await expect(outbox.capture(OTP)).rejects.toThrow('OOM');
  });
});

describe('the dev outbox with STATE_BACKEND=database (ADR-0019 rule 4)', () => {
  const configured = process.env.STATE_BACKEND;

  beforeAll(() => ConfigModule.forRoot({ ignoreEnvFile: true }));

  afterEach(() => {
    if (configured === undefined) delete process.env.STATE_BACKEND;
    else process.env.STATE_BACKEND = configured;
  });

  it.each([
    [undefined, RedisDevOutbox],
    ['database', DisabledDevOutbox],
  ])('STATE_BACKEND=%s keeps messages in %p', async (backend, outbox) => {
    if (backend === undefined) delete process.env.STATE_BACKEND;
    else process.env.STATE_BACKEND = backend;

    const module = await DevOutboxModule.forRoot();

    expect(module.providers).toContainEqual({ provide: DevOutbox, useClass: outbox });
  });

  it('keeps nothing and refuses to be read (FORBIDDEN + DEV_OUTBOX_DISABLED), naming Redis', async () => {
    const outbox: DevOutbox = new DisabledDevOutbox();

    await expect(outbox.capture(OTP)).resolves.toBe(false);
    const refusal = await outbox.list({ first: 20 }).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(ForbiddenException);
    expect((refusal as ForbiddenException).getResponse()).toEqual({
      message: 'The dev outbox needs Redis, so it is off with STATE_BACKEND=database',
      extensions: { reason: 'DEV_OUTBOX_DISABLED' },
    });
  });
});
