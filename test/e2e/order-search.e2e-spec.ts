import { INestApplication } from '@nestjs/common';
import { FulfillmentType, PaymentMethod, Prisma } from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestApp } from '../helpers/app.helper';
import { signInAdmin, signInUser } from '../helpers/auth.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { resetDb, seedMinimal, takeOrderNumber } from '../helpers/db.helper';

// UAT-043: staff find an order by number, phone, name or email and filter by date, fulfilment and payment.
// UAT-009: a customer's order history comes a page at a time.
describe('Staff order search and paged order history (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let staffToken: string;
  let customerToken: string;
  const numbers: Record<string, number> = {};

  const createOrder = async (id: string, data: Partial<Prisma.OrderUncheckedCreateInput>) => {
    numbers[id] = await takeOrderNumber(prisma);
    await prisma.order.create({
      data: {
        id,
        orderNumber: numbers[id],
        userId: 'seed_user',
        currency: 'GHS',
        pricingVersion: 0,
        grandTotal: 10,
        contactEmail: 'user@example.com',
        contactPhone: '+233244000000',
        ...data,
      },
    });
  };

  const search = async (args: string, token = staffToken) => {
    const res = await gqlRequest(app, `{ orders(first: 100${args}) { id } }`, undefined, token).expect(200);
    const body = res.body as {
      data?: { orders: { id: string }[] } | null;
      errors?: { message: string; extensions: { code: string } }[];
    };
    return { ids: body.data?.orders.map((order) => order.id), errors: body.errors };
  };

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    await resetDb(prisma);
    await seedMinimal(prisma);
    staffToken = await signInAdmin(app);
    customerToken = await signInUser(app);
    await prisma.user.create({
      data: { id: 'search_kwame', email: 'kwame@example.com', name: 'Kwame Mensah', phoneNumber: '+233209999999' },
    });
    // The seeded customer ("Regular User"): a pickup paid in cash, contact phone typed in the national format.
    await createOrder('search_pickup', {
      fulfillmentType: FulfillmentType.PICKUP,
      paymentMethod: PaymentMethod.CASH_ON_DELIVERY,
      contactPhone: '0244111111',
      contactEmail: 'User@Example.com',
      createdAt: new Date('2026-12-01T10:00:00Z'),
    });
    await createOrder('search_kwame_order', {
      userId: 'search_kwame',
      contactEmail: 'kwame@example.com',
      contactPhone: '+233201234567',
      contactName: 'Kwame Mensah',
      createdAt: new Date('2026-12-02T10:00:00Z'),
    });
    await createOrder('search_guest', {
      userId: null,
      guestPhone: '+233555000111',
      guestPhoneVerifiedAt: new Date('2026-12-03T09:00:00Z'),
      contactName: 'Adwoa Guest',
      contactEmail: null,
      contactPhone: '+233555000111',
      createdAt: new Date('2026-12-03T10:00:00Z'),
    });
    await createOrder('search_deleted', {
      contactPhone: '0244111111',
      deleted: true,
      deletedAt: new Date(),
      createdAt: new Date('2026-12-04T10:00:00Z'),
    });
  });

  afterAll(async () => {
    await app.close();
  });

  describe('orders (staff)', () => {
    it('lists every live order, newest first, without criteria', async () => {
      expect(await search('')).toEqual({
        ids: ['search_guest', 'search_kwame_order', 'search_pickup'],
        errors: undefined,
      });
    });

    it('finds an order by its number', async () => {
      expect((await search(`, orderNumber: ${numbers.search_kwame_order}`)).ids).toEqual(['search_kwame_order']);
    });

    it.each([
      ['a contact phone typed in another format', '+233 24 411 1111', 'search_pickup'],
      ["the account's phone", '0209999999', 'search_kwame_order'],
      ["a guest's verified phone", '0555000111', 'search_guest'],
    ])('finds an order by %s', async (_, phone, expected) => {
      expect((await search(`, phone: "${phone}"`)).ids).toEqual([expected]);
    });

    it.each([
      ['the contact email, ignoring case', 'USER@example.com', 'search_pickup'],
      ["the account's email", 'Kwame@Example.com', 'search_kwame_order'],
    ])('finds an order by %s', async (_, email, expected) => {
      expect((await search(`, email: "${email}"`)).ids).toEqual([expected]);
    });

    it.each([
      ["part of the account's name", 'regular', 'search_pickup'],
      ['part of the contact name', 'MENSAH', 'search_kwame_order'],
      ["a guest's name", 'adwoa', 'search_guest'],
    ])('finds an order by %s', async (_, name, expected) => {
      expect((await search(`, name: "${name}"`)).ids).toEqual([expected]);
    });

    it('takes a name with wildcard characters literally', async () => {
      expect((await search(`, name: "%%%"`)).ids).toEqual([]);
    });

    it('filters by placed date range, fulfilment type and payment method', async () => {
      expect((await search(', placedFrom: "2026-12-02T00:00:00Z", placedTo: "2026-12-03T00:00:00Z"')).ids).toEqual([
        'search_kwame_order',
      ]);
      expect((await search(', fulfillmentType: PICKUP')).ids).toEqual(['search_pickup']);
      expect((await search(', paymentMethod: CASH_ON_DELIVERY')).ids).toEqual(['search_pickup']);
    });

    it('needs every criterion to match', async () => {
      expect((await search(', fulfillmentType: DELIVERY, name: "regular"')).ids).toEqual([]);
    });

    it.each([
      [
        'a date range that ends before it starts',
        ', placedFrom: "2026-12-03T00:00:00Z", placedTo: "2026-12-02T00:00:00Z"',
      ],
      ['a name under 3 characters', ', name: "ab"'],
    ])('refuses %s', async (_, args) => {
      expect((await search(args)).errors?.[0].extensions.code).toBe('BAD_REQUEST');
    });

    it('is refused to a customer', async () => {
      expect((await search(', name: "regular"', customerToken)).errors?.[0].extensions.code).toBe('FORBIDDEN');
    });
  });

  describe('userOrders', () => {
    const page = async (args: string) => {
      const res = await gqlRequest(app, `{ userOrders${args} { id } }`, undefined, customerToken).expect(200);
      expect(res.body.errors).toBeUndefined();
      return (res.body.data.userOrders as { id: string }[]).map((order) => order.id);
    };

    beforeAll(async () => {
      for (let i = 1; i <= 3; i++) {
        await createOrder(`history_${i}`, { createdAt: new Date(`2026-12-1${i}T10:00:00Z`) });
      }
    });

    it("pages the customer's own live orders, newest first", async () => {
      const first = await page('(first: 2)');
      const second = await page(`(first: 2, after: "${first[1]}")`);

      expect([...first, ...second]).toEqual(['history_3', 'history_2', 'history_1', 'search_pickup']);
      expect(await page(`(first: 2, after: "${second[1]}")`)).toEqual([]);
    });

    it('refuses more than 100 a page', async () => {
      const res = await gqlRequest(app, '{ userOrders(first: 101) { id } }', undefined, customerToken).expect(200);

      expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    });
  });
});
