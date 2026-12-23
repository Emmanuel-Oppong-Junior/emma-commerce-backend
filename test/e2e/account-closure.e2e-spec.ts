import { INestApplication } from '@nestjs/common';
import { Redis } from 'ioredis';
import { PrismaService } from '../../src/prisma/prisma.service';
import { REDIS_CLIENT } from '../../src/redis/redis.module';
import { LoyaltyLedger } from '../../src/loyalty/loyalty-ledger.service';
import { createTestApp } from '../helpers/app.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { resetDb, seedMinimal, takeOrderNumber } from '../helpers/db.helper';
import { AuthTokens, signInAdmin, signInUser, signUpUser } from '../helpers/auth.helper';

const CLOSE_MINE = `mutation Close($input: CloseMyAccountInput!) { closeMyAccount(input: $input) }`;
const CLOSE_CUSTOMER = `mutation Close($input: CloseCustomerAccountInput!) {
  closeCustomerAccount(input: $input) { id email name isActive closedAt }
}`;
const EXPORT = `{ myDataExport }`;
const SIGN_IN = `mutation SignIn($input: SignInInput!) { signIn(input: $input) { accessToken } }`;
const REFRESH = `mutation Refresh($input: RefreshTokenInput!) { refreshToken(input: $input) { accessToken } }`;
const PASSWORD = 'Cl0se-me!pass';

type GqlError = { message: string; extensions: { code: string; reason?: string } };

describe('Account closure and data export (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: Redis;
  let adminToken: string;

  const gql = (query: string, variables: Record<string, unknown>, token?: string) =>
    gqlRequest(app, query, variables, token).expect(200);
  const errorOf = (res: { body: { errors?: GqlError[] } }) => res.body.errors?.[0]?.extensions;

  async function customer(email: string, name: string): Promise<{ id: string; tokens: AuthTokens }> {
    const tokens = await signUpUser(app, { email, password: PASSWORD, name });
    const { id } = await prisma.user.findUniqueOrThrow({ where: { email } });
    return { id, tokens };
  }

  async function order(userId: string, data: { status: 'PLACED' | 'COMPLETED'; shippingAddressId?: string }) {
    return prisma.order.create({
      data: {
        orderNumber: await takeOrderNumber(prisma),
        userId,
        grandTotal: 120,
        currency: 'GHS',
        pricingVersion: 0,
        paymentMethod: 'ONLINE',
        contactEmail: 'snapshot@example.com',
        contactPhone: '+233244500001',
        shippingAddressSnapshot: { street: '1 Snapshot Rd', city: 'Accra' },
        ...data,
      },
    });
  }

  const address = (userId: string, street: string) =>
    prisma.address.create({
      data: { userId, street, city: 'Accra', country: 'GH', recipientName: 'Ama Mensah', phone: '+233244500002' },
    });

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    redis = app.get(REDIS_CLIENT);
    await resetDb(prisma);
    await seedMinimal(prisma);
    adminToken = await signInAdmin(app);
  });

  afterAll(async () => {
    await resetDb(prisma);
    await app.close();
  });

  describe('data export', () => {
    it("returns the caller's own data only", async () => {
      const ama = await customer('ama-export@example.com', 'Ama Export');
      const kofi = await customer('kofi-export@example.com', 'Kofi Other');
      const amaOrder = await order(ama.id, { status: 'COMPLETED' });
      const kofiOrder = await order(kofi.id, { status: 'COMPLETED' });
      await address(ama.id, '12 Ama Street');
      await address(kofi.id, '99 Kofi Street');
      for (const [customerId, subject] of [
        [ama.id, 'Ama asks about delivery'],
        [kofi.id, 'Kofi complains'],
      ]) {
        await prisma.supportThread.create({
          data: {
            customerId,
            subject,
            lastCustomerMessageAt: new Date(),
            messages: { create: { authorType: 'CUSTOMER', body: `${subject}: hello` } },
          },
        });
      }

      const res = await gql(EXPORT, {}, ama.tokens.accessToken);

      expect(res.body.errors).toBeUndefined();
      const document = res.body.data.myDataExport;
      // Names are stored lower-cased today (UAT-025): the export shows what is stored.
      const stored = await prisma.user.findUniqueOrThrow({ where: { id: ama.id } });
      expect(document.account).toMatchObject({ id: ama.id, email: 'ama-export@example.com', name: stored.name });
      expect(stored.name?.toLowerCase()).toBe('ama export');
      expect(document.account).not.toHaveProperty('password');
      expect(document.addresses.map((a: { street: string }) => a.street)).toEqual(['12 Ama Street']);
      expect(document.orders.map((o: { orderNumber: number }) => o.orderNumber)).toEqual([amaOrder.orderNumber]);
      expect(document.orders[0].grandTotal).toBe('120');
      expect(document.supportThreads).toEqual([
        expect.objectContaining({
          subject: 'Ama asks about delivery',
          messages: [expect.objectContaining({ authorType: 'CUSTOMER', body: 'Ama asks about delivery: hello' })],
        }),
      ]);
      const serialised = JSON.stringify(document).toLowerCase();
      expect(serialised).not.toContain('kofi');
      expect(serialised).not.toContain(kofi.id.toLowerCase());
      expect(JSON.stringify(document)).not.toContain(String(kofiOrder.orderNumber));
    });

    it('needs a signed-in caller', async () => {
      expect(errorOf(await gql(EXPORT, {}))?.code).toBe('UNAUTHENTICATED');
    });
  });

  describe('closeMyAccount', () => {
    let closer: { id: string; tokens: AuthTokens };
    let openOrderId: string;
    let usedAddressId: string;

    beforeAll(async () => {
      closer = await customer('close-me@example.com', 'Esi Closer');
      usedAddressId = (await address(closer.id, '5 Used Lane')).id;
      await address(closer.id, '7 Spare Lane');
      await order(closer.id, { status: 'COMPLETED', shippingAddressId: usedAddressId });
      openOrderId = (await order(closer.id, { status: 'PLACED' })).id;
      await prisma.authProvider.create({ data: { userId: closer.id, provider: 'google', providerId: 'g-closer' } });
      await prisma.notificationPreference.create({
        data: { userId: closer.id, category: 'MARKETING', channel: 'EMAIL', enabled: true },
      });
      await prisma.review.create({
        data: { userId: closer.id, productId: 'seed_prod1', score: 4, comment: 'Kept after closing' },
      });
      const ledger = app.get(LoyaltyLedger);
      await prisma.$transaction((tx) => ledger.adjust(tx, closer.id, 300, 'Welcome', 'seed_admin', new Date()));
      await prisma.supportThread.create({
        data: {
          customerId: closer.id,
          subject: 'Where is my parcel?',
          lastCustomerMessageAt: new Date(),
          messages: { create: { authorType: 'CUSTOMER', body: 'My number is 0244 000 000' } },
        },
      });
    });

    it('needs the password, and refuses a wrong one', async () => {
      // input and password are non-null in the schema: without them the operation is refused before it runs.
      for (const args of ['', '(input: {})']) {
        const missing = await gqlRequest(
          app,
          `mutation { closeMyAccount${args} }`,
          undefined,
          closer.tokens.accessToken,
        ).expect(400);
        expect(missing.body.errors[0].extensions.code).toBe('GRAPHQL_VALIDATION_FAILED');
      }
      const empty = await gql(CLOSE_MINE, { input: { password: '' } }, closer.tokens.accessToken);
      expect(errorOf(empty)).toMatchObject({ code: 'BAD_REQUEST', reason: 'PASSWORD_REQUIRED' });
      const wrong = await gql(CLOSE_MINE, { input: { password: 'not-it' } }, closer.tokens.accessToken);
      expect(errorOf(wrong)).toMatchObject({ code: 'BAD_REQUEST', reason: 'WRONG_PASSWORD' });
    });

    it('tells a social-only account to set a password first, whatever it sends', async () => {
      const social = await customer('close-social@example.com', 'Kofi Social');
      await prisma.user.update({ where: { id: social.id }, data: { password: null } });

      const res = await gql(CLOSE_MINE, { input: { password: PASSWORD } }, social.tokens.accessToken);

      expect(errorOf(res)).toMatchObject({ code: 'BAD_REQUEST', reason: 'PASSWORD_REQUIRED' });
      expect(res.body.errors[0].message).toContain('forgotPassword');
      expect(await prisma.user.findUniqueOrThrow({ where: { id: social.id } })).toMatchObject({ closedAt: null });
    });

    it('is refused while an order is unfinished, and changes nothing', async () => {
      const res = await gql(CLOSE_MINE, { input: { password: PASSWORD } }, closer.tokens.accessToken);

      expect(errorOf(res)).toMatchObject({ code: 'CONFLICT', reason: 'OPEN_ORDERS' });
      const user = await prisma.user.findUniqueOrThrow({ where: { id: closer.id } });
      expect(user).toMatchObject({ email: 'close-me@example.com', isActive: true, closedAt: null });
    });

    it('clears the personal data, keeps the orders and reviews, forfeits points and ends every session', async () => {
      await prisma.order.update({ where: { id: openOrderId }, data: { status: 'CANCELLED' } });

      const res = await gql(CLOSE_MINE, { input: { password: PASSWORD } }, closer.tokens.accessToken);

      expect(res.body.errors).toBeUndefined();
      expect(res.body.data.closeMyAccount).toBe(true);
      const user = await prisma.user.findUniqueOrThrow({ where: { id: closer.id } });
      expect(user).toMatchObject({
        email: `closed-${closer.id}@closed.invalid`,
        name: null,
        password: null,
        phoneNumber: null,
        isActive: false,
      });
      expect(user.closedAt).toBeInstanceOf(Date);

      const addresses = await prisma.address.findMany({ where: { userId: closer.id } });
      expect(addresses).toEqual([
        expect.objectContaining({ id: usedAddressId, street: '[removed]', recipientName: null, phone: null }),
      ]);
      const orders = await prisma.order.findMany({ where: { userId: closer.id } });
      expect(orders).toHaveLength(2);
      expect(orders.every((o) => o.contactEmail === 'snapshot@example.com')).toBe(true);
      expect(await prisma.authProvider.count({ where: { userId: closer.id } })).toBe(0);
      expect(await prisma.refreshToken.count({ where: { userId: closer.id } })).toBe(0);
      expect(await prisma.supportThread.count({ where: { customerId: closer.id } })).toBe(0);

      expect(await prisma.notificationPreference.findMany({ where: { userId: closer.id } })).toEqual([
        expect.objectContaining({ channel: 'EMAIL', enabled: false }),
      ]);
      expect(await prisma.consentEvent.findMany({ where: { userId: closer.id } })).toEqual([
        expect.objectContaining({ action: 'WITHDRAWN', source: 'ACCOUNT_CLOSED' }),
      ]);
      expect(await prisma.loyaltyAccount.findUnique({ where: { userId: closer.id } })).toMatchObject({ balance: 0 });
      expect(
        await prisma.loyaltyTransaction.findFirst({ where: { userId: closer.id, reason: 'Account closed' } }),
      ).toMatchObject({ type: 'ADJUST', points: -300 });

      const review = await prisma.review.findFirstOrThrow({ where: { userId: closer.id } });
      const shown = await gql(`{ review(reviewId: "${review.id}") { comment user { displayName } } }`, {});
      expect(shown.body.data.review).toEqual({ comment: 'Kept after closing', user: { displayName: 'Customer' } });

      expect(
        await prisma.notification.findFirst({ where: { userId: closer.id, templateKey: 'account.security_changed' } }),
      ).toBeTruthy();
      expect(
        await prisma.auditLog.findFirst({ where: { entity: 'User', entityId: closer.id, action: 'ACCOUNT_CLOSE' } }),
      ).toMatchObject({ userId: closer.id, details: { closedBy: 'CUSTOMER' } });
    });

    it('refuses sign-in, refresh and the old access token afterwards', async () => {
      const signIn = await gql(SIGN_IN, { input: { email: 'close-me@example.com', password: PASSWORD } });
      expect(errorOf(signIn)?.code).toBe('UNAUTHENTICATED');
      const refresh = await gql(REFRESH, { input: { refreshToken: closer.tokens.refreshToken } });
      expect(errorOf(refresh)?.code).toBe('UNAUTHENTICATED');
      expect(errorOf(await gql(EXPORT, {}, closer.tokens.accessToken))?.code).toBe('UNAUTHENTICATED');
    });

    it('lets the email sign up again as a new account', async () => {
      const again = await customer('close-me@example.com', 'Esi Again');
      expect(again.id).not.toBe(closer.id);
    });
  });

  describe('closeCustomerAccount (staff)', () => {
    let target: { id: string };

    beforeAll(async () => {
      target = await customer('staff-closes@example.com', 'Yaw Request');
    });

    it('needs user.manage', async () => {
      const res = await gql(CLOSE_CUSTOMER, { input: { userId: target.id, reason: 'Asked' } }, await signInUser(app));
      expect(errorOf(res)?.code).toBe('FORBIDDEN');
    });

    it('needs a recent step-up', async () => {
      const keys = await redis.keys('mfa:step-up:*');
      if (keys.length > 0) await redis.del(...keys);

      const res = await gql(CLOSE_CUSTOMER, { input: { userId: target.id, reason: 'Asked' } }, adminToken);

      expect(errorOf(res)?.reason).toBe('STEP_UP_REQUIRED');
      adminToken = await signInAdmin(app);
    });

    it("closes the account with the customer's reason, audited, and it cannot be restored", async () => {
      const reason = 'Customer asked by phone on 16 Dec';
      const res = await gql(CLOSE_CUSTOMER, { input: { userId: target.id, reason } }, adminToken);

      expect(res.body.errors).toBeUndefined();
      expect(res.body.data.closeCustomerAccount).toMatchObject({
        email: `closed-${target.id}@closed.invalid`,
        name: null,
        isActive: false,
      });
      expect(
        await prisma.auditLog.findFirst({ where: { entityId: target.id, action: 'ACCOUNT_CLOSE' } }),
      ).toMatchObject({ userId: 'seed_admin', details: { closedBy: 'STAFF', reason } });

      const restore = await gql(`mutation { deArchiveUser(id: "${target.id}") { id } }`, {}, adminToken);
      expect(errorOf(restore)).toMatchObject({ code: 'CONFLICT', reason: 'ACCOUNT_CLOSED' });
      const again = await gql(CLOSE_CUSTOMER, { input: { userId: target.id, reason } }, adminToken);
      expect(errorOf(again)).toMatchObject({ code: 'CONFLICT', reason: 'ACCOUNT_ALREADY_CLOSED' });
    });

    it('refuses a staff account', async () => {
      const res = await gql(CLOSE_CUSTOMER, { input: { userId: 'seed_super_admin', reason: 'No' } }, adminToken);
      expect(errorOf(res)).toMatchObject({ code: 'FORBIDDEN', reason: 'STAFF_ACCOUNT' });
    });
  });
});
