import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { PaystackClient } from '../../src/payment/paystack.client';
import { AuditService } from '../../src/commons/audit.service';
import { createTestApp } from '../helpers/app.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { resetDb, seedMinimal, seedPaymentAttempt } from '../helpers/db.helper';
import { signInAdmin, signInSuperAdmin, signInUser, signInWithPassword } from '../helpers/auth.helper';
import { quoteHashFor } from '../helpers/checkout.helper';
import { shipmentOf } from '../helpers/shipment.helper';

describe('Audit log for privileged mutations (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userToken: string;
  let adminToken: string;
  let superAdminToken: string;
  let adminId: string;
  let superAdminId: string;
  const paystack = { createRefund: jest.fn(async () => ({ id: 'rf_audit', status: 'processed' })) };

  const run = async (query: string, token: string) => {
    const res = await gqlRequest(app, query, undefined, token).expect(200);
    expect(res.body.errors).toBeUndefined();
    return res.body.data;
  };
  const auditRows = (entity: string, entityId: string) =>
    prisma.auditLog.findMany({ where: { entity, entityId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp((builder) => builder.overrideProvider(PaystackClient).useValue(paystack)));
    await resetDb(prisma);
    await seedMinimal(prisma);
    userToken = await signInUser(app);
    adminToken = await signInAdmin(app);
    superAdminToken = await signInSuperAdmin(app);
    adminId = (await prisma.user.findUniqueOrThrow({ where: { email: 'admin@example.com' } })).id;
    superAdminId = (await prisma.user.findUniqueOrThrow({ where: { email: 'super_admin@example.com' } })).id;
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await app.close();
  });

  it('records who created an account with its email and role, and who archived it, without secrets', async () => {
    const created = await run(
      `mutation { createUser(createUserInput: { name: "audit staff", email: "audit-staff@example.com",
        password: "Staff@12345", role: ADMIN, isActive: true }) { id } }`,
      superAdminToken,
    );
    const userId = created.createUser.id;
    await run(`mutation { archiveUser(id: "${userId}") { id } }`, superAdminToken);

    const rows = await auditRows('User', userId);

    expect(rows.map(({ action, userId: actor, details }) => ({ action, actor, details }))).toEqual([
      {
        action: 'CREATE',
        actor: superAdminId,
        details: { email: 'audit-staff@example.com', role: 'ADMIN', isActive: true },
      },
      {
        action: 'ARCHIVE',
        actor: superAdminId,
        details: { role: 'ADMIN', changes: { isActive: { from: true, to: false } } },
      },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/Staff@12345|\$2[aby]\$/);
  });

  it('records each step and the refund of a return with the admin, amounts and provider reference', async () => {
    const address = await run(
      `mutation { createAddress(input: { street: "1 Audit St", city: "Accra", recipientName: "Test Customer", phone: "0244000000", region: GREATER_ACCRA,
        zipCode: "00233", country: "GH" }) { id } }`,
      userToken,
    );
    await run('mutation { addToCart(input: { variantId: "seed_var1", quantity: 1 }) { id } }', userToken);
    const order = await run(
      `mutation { createOrder(input: { quoteHash: "${await quoteHashFor(app, userToken, { fulfillmentType: 'DELIVERY', shippingAddressId: address.createAddress.id })}", fulfillmentType: DELIVERY, shippingAddressId: "${address.createAddress.id}",
        contactEmail: "user@example.com", contactPhone: "+233244000000" }) { id } }`,
      userToken,
    );
    const orderId = order.createOrder.id;
    const { grandTotal } = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    await seedPaymentAttempt(prisma, {
      orderId,
      status: 'CAPTURED',
      reference: `ref-${orderId}`,
      amount: grandTotal.toNumber(),
    });
    await prisma.order.update({ where: { id: orderId }, data: { status: 'COMPLETED' } });
    // P6-R.1: a return names delivered units, so the order's goods are delivered first.
    await prisma.shipment.update({
      where: { id: await shipmentOf(prisma, orderId) },
      data: { status: 'DELIVERED', dispatchedAt: new Date(), deliveredAt: new Date() },
    });
    const [item] = await prisma.orderItem.findMany({ where: { orderId } });
    const request = await run(
      `mutation { requestReturn(input: { orderId: "${orderId}", lines: [{ orderItemId: "${item.id}", quantity: 1, reason: DAMAGED }] }) { id lines { id } } }`,
      userToken,
    );
    const returnId = request.requestReturn.id;
    const lineId = request.requestReturn.lines[0].id;

    await run(`mutation { approveReturn(input: { returnRequestId: "${returnId}" }) { status } }`, adminToken);
    await run(
      `mutation { receiveReturn(input: { returnRequestId: "${returnId}", lines: [{ returnLineId: "${lineId}", receivedQuantity: 1 }] }) { status } }`,
      adminToken,
    );
    await run(
      `mutation { inspectReturn(input: { returnRequestId: "${returnId}", lines: [{ returnLineId: "${lineId}", restockQuantity: 0, writeOffQuantity: 1 }] }) { status } }`,
      adminToken,
    );
    await run(`mutation { refundReturn(input: { returnRequestId: "${returnId}" }) { status } }`, adminToken);

    const refund = await prisma.refund.findUniqueOrThrow({ where: { returnRequestId: returnId } });
    const amount = refund.amount.toString();
    const rows = await auditRows('ReturnRequest', returnId);
    expect(rows.map(({ action, userId: actor, details }) => ({ action, actor, details }))).toEqual([
      { action: 'STATUS_CHANGE', actor: adminId, details: { orderId, from: 'REQUESTED', to: 'APPROVED' } },
      {
        action: 'STATUS_CHANGE',
        actor: adminId,
        details: { orderId, from: 'APPROVED', to: 'RECEIVED', lines: [{ returnLineId: lineId, receivedQuantity: 1 }] },
      },
      {
        action: 'STATUS_CHANGE',
        actor: adminId,
        details: {
          orderId,
          from: 'RECEIVED',
          to: 'INSPECTED',
          lines: [{ returnLineId: lineId, restockQuantity: 0, writeOffQuantity: 1 }],
          movements: [],
        },
      },
      {
        action: 'STATUS_CHANGE',
        actor: adminId,
        details: {
          orderId,
          from: 'INSPECTED',
          to: 'REFUND_PENDING',
          refundId: refund.id,
          amount,
          shippingAmount: '0',
          method: 'PROVIDER',
        },
      },
      {
        action: 'REFUND',
        actor: adminId,
        details: {
          orderId,
          from: 'REFUND_PENDING',
          to: 'REFUNDED',
          amount,
          providerReference: `ref-${orderId}`,
          providerRefundId: 'rf_audit',
          source: 'SEND',
        },
      },
    ]);
    expect((await auditRows('Refund', refund.id)).map(({ action, userId: actor }) => ({ action, actor }))).toEqual([
      { action: 'CREATE', actor: adminId },
      { action: 'STATUS_CHANGE', actor: adminId },
      { action: 'REFUND', actor: adminId },
    ]);
  });

  it('rolls the change back when its audit row cannot be written', async () => {
    const created = await run(
      'mutation { createPromotion(input: { name: "Audit sale", scope: CART, type: PERCENT, value: "10" }) { id } }',
      adminToken,
    );
    const promotionId = created.createPromotion.id;
    jest.spyOn(app.get(AuditService), 'log').mockRejectedValueOnce(new Error('audit insert failed'));

    const res = await gqlRequest(
      app,
      `mutation { updatePromotion(id: "${promotionId}", input: { value: "50" }) { id } }`,
      undefined,
      adminToken,
    ).expect(200);

    expect(res.body.errors).toBeDefined();
    const promotion = await prisma.promotion.findUniqueOrThrow({ where: { id: promotionId } });
    expect(promotion.value?.toFixed(2)).toBe('10.00');
    expect((await auditRows('Promotion', promotionId)).map((row) => row.action)).toEqual(['CREATE']);
  });

  describe('auditLog query (UAT-010)', () => {
    const query = `query AuditLog($first: Int, $after: ID, $entity: String, $entityId: ID, $action: String,
        $actorId: ID, $from: DateTime, $to: DateTime) {
      auditLog(first: $first, after: $after, entity: $entity, entityId: $entityId, action: $action,
          actorId: $actorId, from: $from, to: $to) {
        totalCount hasNextPage
        nodes { id entity entityId action actor { id name email } details createdAt }
      }
    }`;
    const auditLog = (variables: Record<string, unknown>, token = superAdminToken) =>
      gqlRequest(app, query, variables, token).expect(200);

    beforeAll(async () => {
      await prisma.auditLog.createMany({
        data: [
          {
            entity: 'Probe',
            entityId: 'p1',
            action: 'CREATE',
            userId: adminId,
            createdAt: new Date('2026-01-01T10:00:00Z'),
          },
          {
            entity: 'Probe',
            entityId: 'p1',
            action: 'UPDATE',
            userId: superAdminId,
            details: { price: { from: '1.00', to: '2.00' } },
            createdAt: new Date('2026-01-02T10:00:00Z'),
          },
          {
            entity: 'Probe',
            entityId: 'p2',
            action: 'UPDATE',
            userId: adminId,
            createdAt: new Date('2026-01-03T10:00:00Z'),
          },
          {
            entity: 'Probe',
            entityId: 'p2',
            action: 'DELETE',
            userId: null,
            createdAt: new Date('2026-01-04T10:00:00Z'),
          },
        ],
      });
    });

    it('lists entries newest first with actor and details, paged by cursor', async () => {
      const first = await auditLog({ entity: 'Probe', first: 3 });
      expect(first.body.errors).toBeUndefined();
      const page = first.body.data.auditLog;
      expect(page.totalCount).toBe(4);
      expect(page.hasNextPage).toBe(true);
      expect(page.nodes.map((n: { action: string; entityId: string }) => `${n.entityId}:${n.action}`)).toEqual([
        'p2:DELETE',
        'p2:UPDATE',
        'p1:UPDATE',
      ]);
      expect(page.nodes[0].actor).toBeNull();
      expect(page.nodes[2]).toMatchObject({
        actor: { id: superAdminId, email: 'super_admin@example.com', name: 'Super Admin' },
        details: { price: { from: '1.00', to: '2.00' } },
        createdAt: '2026-01-02T10:00:00.000Z',
      });

      const next = await auditLog({ entity: 'Probe', first: 3, after: page.nodes[2].id });
      expect(next.body.data.auditLog.hasNextPage).toBe(false);
      expect(next.body.data.auditLog.nodes.map((n: { action: string }) => n.action)).toEqual(['CREATE']);
    });

    it('filters by record, action, actor and a half-open time range', async () => {
      const actions = async (variables: Record<string, unknown>) =>
        (await auditLog({ entity: 'Probe', ...variables })).body.data.auditLog.nodes.map(
          (n: { entityId: string; action: string }) => `${n.entityId}:${n.action}`,
        );

      await expect(actions({ entityId: 'p1' })).resolves.toEqual(['p1:UPDATE', 'p1:CREATE']);
      await expect(actions({ action: 'UPDATE' })).resolves.toEqual(['p2:UPDATE', 'p1:UPDATE']);
      await expect(actions({ actorId: adminId })).resolves.toEqual(['p2:UPDATE', 'p1:CREATE']);
      await expect(actions({ from: '2026-01-02T10:00:00Z', to: '2026-01-04T10:00:00Z' })).resolves.toEqual([
        'p2:UPDATE',
        'p1:UPDATE',
      ]);
      const reversed = await auditLog({ from: '2026-01-04T00:00:00Z', to: '2026-01-01T00:00:00Z' });
      expect(reversed.body.errors[0].extensions.code).toBe('BAD_REQUEST');
    });

    it('is for audit.view holders (the Owner) only', async () => {
      const byManager = await auditLog({ entity: 'Probe' }, adminToken);
      const byCustomer = await auditLog({ entity: 'Probe' }, userToken);

      expect(byManager.body.errors[0].extensions.code).toBe('FORBIDDEN');
      expect(byCustomer.body.errors[0].extensions.code).toBe('FORBIDDEN');
    });
  });

  describe('sign-in events, search and unchanged saves (UAT-120, UAT-121)', () => {
    const signInAs = (email: string, password: string) =>
      gqlRequest(app, 'mutation SignIn($input: SignInInput!) { signIn(input: $input) { accessToken } }', {
        input: { email, password },
      })
        .set('User-Agent', 'audit-e2e')
        .expect(200);

    it("records a staff member's wrong password, sign-in and sign-out with the client, never a customer's", async () => {
      const since = new Date();
      const userId = (await prisma.user.findUniqueOrThrow({ where: { email: 'user@example.com' } })).id;

      const wrong = await signInAs('admin@example.com', 'Wrong@12345');
      expect(wrong.body.errors[0].extensions.code).toBe('UNAUTHENTICATED');
      const tokens = await signInWithPassword(app, 'admin@example.com', 'Admin@123');
      const signedOut = await gqlRequest(
        app,
        'mutation SignOut($input: SignOutInput!) { signOut(input: $input) }',
        { input: { refreshToken: tokens.refreshToken } },
        tokens.accessToken,
      ).expect(200);
      expect(signedOut.body.errors).toBeUndefined();
      await signInAs('user@example.com', 'Wrong@12345');
      await signInUser(app);

      const rows = await prisma.auditLog.findMany({
        where: { entity: 'User', createdAt: { gte: since }, action: { startsWith: 'SIGN_' } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      expect(rows.map(({ entityId, action, userId: actor }) => ({ entityId, action, actor }))).toEqual([
        { entityId: adminId, action: 'SIGN_IN_FAILED', actor: adminId },
        { entityId: adminId, action: 'SIGN_IN', actor: adminId },
        { entityId: adminId, action: 'SIGN_OUT', actor: adminId },
      ]);
      expect(rows[0].details).toMatchObject({ method: 'PASSWORD', reason: 'WRONG_PASSWORD', userAgent: 'audit-e2e' });
      expect(rows[1].details).toMatchObject({ ip: expect.any(String) });
      expect(rows.some((row) => row.entityId === userId)).toBe(false);
      expect(JSON.stringify(rows)).not.toMatch(/Wrong@12345|Admin@123|eyJ/);
    });

    it('finds entries by record and action ignoring case, and by the actor email', async () => {
      await prisma.auditLog.create({
        data: { entity: 'Store', entityId: 'search-probe', action: 'UPDATE', userId: superAdminId },
      });
      const found = await gqlRequest(
        app,
        `query { auditLog(entity: "store", action: "update", actorEmail: "SUPER_ADMIN@example.com", first: 100) {
          nodes { entityId actor { id } } } }`,
        undefined,
        superAdminToken,
      ).expect(200);

      expect(found.body.errors).toBeUndefined();
      const nodes = found.body.data.auditLog.nodes as { entityId: string; actor: { id: string } }[];
      expect(nodes.map((node) => node.entityId)).toContain('search-probe');
      expect(nodes.every((node) => node.actor.id === superAdminId)).toBe(true);
    });

    it('lists the record kinds held and every action name, for audit.view holders only', async () => {
      const query = 'query { auditLogNames { entities actions } }';
      const names = await gqlRequest(app, query, undefined, superAdminToken).expect(200);
      const byManager = await gqlRequest(app, query, undefined, adminToken).expect(200);

      expect(names.body.errors).toBeUndefined();
      expect(names.body.data.auditLogNames.entities).toEqual(expect.arrayContaining(['Probe', 'Store', 'User']));
      expect(names.body.data.auditLogNames.actions).toEqual(
        expect.arrayContaining(['CREATE', 'UPDATE', 'SIGN_IN', 'SIGN_IN_FAILED', 'SIGN_IN_LOCKED', 'SIGN_OUT']),
      );
      expect(byManager.body.errors[0].extensions.code).toBe('FORBIDDEN');
    });

    it('records nothing for a save that changes nothing', async () => {
      const store = await prisma.store.findFirstOrThrow();
      const before = await prisma.auditLog.count({ where: { entity: 'Store', entityId: store.id } });

      await run(
        `mutation { updateStoreSettings(input: { tradingName: "${store.tradingName}" }) { id } }`,
        superAdminToken,
      );

      expect(await prisma.auditLog.count({ where: { entity: 'Store', entityId: store.id } })).toBe(before);
    });
  });
});
