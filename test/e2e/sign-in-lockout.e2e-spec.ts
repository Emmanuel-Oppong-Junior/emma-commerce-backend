import { INestApplication } from '@nestjs/common';
import { Express } from 'express';
import { createTestApp } from '../helpers/app.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { resetDb, seedMinimal } from '../helpers/db.helper';
import { signUpUser } from '../helpers/auth.helper';
import { PrismaService } from '../../src/prisma/prisma.service';
import { NotificationsService } from '../../src/notifications/notifications.service';

const SIGN_IN = 'mutation S($input: SignInInput!) { signIn(input: $input) { accessToken } }';

type SignInResponse = { body: { data: unknown; errors?: { message: string; extensions: Record<string, unknown> }[] } };

describe('Sign-in lockout per email and network (e2e, D1, UAT-130, UAT-131)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let notices: jest.SpyInstance;

  const signInFrom = (ip: string, email: string, password: string): Promise<SignInResponse> =>
    gqlRequest(app, SIGN_IN, { input: { email, password } }).set('X-Forwarded-For', ip).expect(200);

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    // As main.ts with the default TRUST_PROXY: the client address comes from X-Forwarded-For set by a loopback proxy.
    (app.getHttpAdapter().getInstance() as Express).set('trust proxy', 'loopback');
    await resetDb(prisma);
    await seedMinimal(prisma);
    notices = jest.spyOn(app.get(NotificationsService), 'sendSecurityNotice');
  });

  beforeEach(() => notices.mockClear());

  afterAll(() => app.close());

  const lockNotices = () => notices.mock.calls.filter(([, , kind]) => kind === 'SIGN_IN_LOCKED');

  it("locks a stranger's network only: the holder still signs in from another, and is told once", async () => {
    await signUpUser(app, { email: 'pair-holder@test.com', password: 'Password@1', name: 'Holder' });
    const { id } = await prisma.user.findUniqueOrThrow({ where: { email: 'pair-holder@test.com' } });

    const stranger: SignInResponse[] = [];
    for (let i = 0; i < 6; i++) stranger.push(await signInFrom('203.0.113.10', 'pair-holder@test.com', 'Wrong@123'));
    const strangerRight = await signInFrom('203.0.113.10', 'pair-holder@test.com', 'Password@1');
    const holder = await signInFrom('198.51.100.20', 'pair-holder@test.com', 'Password@1');

    stranger.slice(0, 5).forEach((res) => expect(res.body.errors![0].message).toBe('Invalid email or password'));
    for (const res of [stranger[5], strangerRight]) {
      expect(res.body.errors![0].extensions).toMatchObject({
        code: 'TOO_MANY_REQUESTS',
        reason: 'TOO_MANY_ATTEMPTS',
        retryAfterSeconds: expect.any(Number),
      });
    }
    expect(holder.body.errors).toBeUndefined();
    expect(lockNotices()).toEqual([[id, 'pair-holder@test.com', 'SIGN_IN_LOCKED']]);
  });

  it('answers an unknown email exactly like a known one, and tells nobody', async () => {
    await signUpUser(app, { email: 'enum-known@test.com', password: 'Password@1', name: 'Known' });
    const shape = (res: SignInResponse) => ({
      message: res.body.errors![0].message.replace(/\d+ seconds/, 'N seconds'),
      code: res.body.errors![0].extensions.code,
      reason: res.body.errors![0].extensions.reason,
    });

    const known: ReturnType<typeof shape>[] = [];
    const unknown: ReturnType<typeof shape>[] = [];
    for (let i = 0; i < 6; i++) {
      known.push(shape(await signInFrom('203.0.113.30', 'enum-known@test.com', 'Wrong@123')));
      unknown.push(shape(await signInFrom('203.0.113.30', 'enum-unknown@test.com', 'Wrong@123')));
    }

    expect(unknown).toEqual(known);
    expect(known[5]).toMatchObject({ code: 'TOO_MANY_REQUESTS', reason: 'TOO_MANY_ATTEMPTS' });
    expect(notices.mock.calls.map(([, to]) => to)).toEqual(['enum-known@test.com']);
  });

  it('past 20 failures an hour makes new networks wait, never the networks the holder signs in from', async () => {
    const email = 'spread-holder@test.com';
    await signUpUser(app, { email, password: 'Password@1', name: 'Holder' });
    const [holderIp, ...helperIps] = ['198.51.100.40', '198.51.100.41', '198.51.100.42'];
    for (const ip of [holderIp, ...helperIps]) {
      expect((await signInFrom(ip, email, 'Password@1')).body.errors).toBeUndefined();
    }

    for (let i = 0; i < 20; i++) {
      const res = await signInFrom(`203.0.113.${100 + i}`, email, 'Wrong@123');
      expect(res.body.errors![0].message).toBe('Invalid email or password');
    }
    // Known networks are never made to wait, and their failures still count: 28 failures = a 256 s wait.
    for (const ip of helperIps) {
      for (let i = 0; i < 4; i++) {
        expect((await signInFrom(ip, email, 'Wrong@123')).body.errors![0].message).toBe('Invalid email or password');
      }
    }
    const firstNew = await signInFrom('203.0.113.200', email, 'Wrong@123');
    const secondNew = await signInFrom('203.0.113.201', email, 'Password@1');
    const holder = await signInFrom(holderIp, email, 'Password@1');

    expect(firstNew.body.errors![0].message).toBe('Invalid email or password');
    expect(secondNew.body.errors![0].extensions).toMatchObject({
      code: 'TOO_MANY_REQUESTS',
      reason: 'TOO_MANY_ATTEMPTS',
      retryAfterSeconds: expect.any(Number),
    });
    expect(secondNew.body.errors![0].extensions.retryAfterSeconds as number).toBeLessThanOrEqual(256);
    expect(holder.body.errors).toBeUndefined();
    expect(lockNotices()).toHaveLength(1);
  });
});
