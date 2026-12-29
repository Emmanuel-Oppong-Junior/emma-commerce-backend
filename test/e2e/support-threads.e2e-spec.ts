import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestApp } from '../helpers/app.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { resetDb, seedMinimal, takeOrderNumber } from '../helpers/db.helper';
import { signInAdmin, signInUser, signUpUser } from '../helpers/auth.helper';
import { itWhereGuarded } from '../helpers/guards.helper';

// P10-K.4 (UAT-040): a customer contacts the store about an order or in general and reads the reply; staff with
// support.message (Owner, Manager, Support) work the queue.

type GqlResult = {
  data?: Record<string, any>;
  errors?: { message: string; extensions: { code: string; reason?: string } }[];
};

const THREAD_FIELDS = 'id orderId orderNumber subject status hasUnreadReply closedAt customer { displayName }';

describe('Support threads (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let managerToken: string;
  let customerToken: string;
  let otherToken: string;
  let supportToken: string;
  let cashierToken: string;
  let orderId: string;
  let orderNumber: number;
  let otherOrderId: string;
  let threadId: string;

  const gql = async (query: string, token?: string): Promise<GqlResult> =>
    (await gqlRequest(app, query, undefined, token).expect(200)).body;
  const codeOf = (result: GqlResult) => result.errors?.[0]?.extensions.code;
  const reasonOf = (result: GqlResult) => result.errors?.[0]?.extensions.reason;

  const staffMember = async (email: string, roleKey: string): Promise<string> => {
    const { accessToken } = await signUpUser(app, { email, password: 'Str0ng!Passw0rd', name: 'Ama Serwaa Mensah' });
    const [user, store, role] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { email } }),
      prisma.store.findFirstOrThrow(),
      prisma.staffRole.findUniqueOrThrow({ where: { key: roleKey } }),
    ]);
    await prisma.storeMembership.create({ data: { userId: user.id, storeId: store.id, roleId: role.id } });
    // signUp stores names in lower case (UAT-025); staff accounts carry their name as written.
    await prisma.user.update({ where: { id: user.id }, data: { name: 'Ama Serwaa Mensah' } });
    return accessToken;
  };

  const createOrder = async (userId: string) =>
    prisma.order.create({
      data: {
        orderNumber: await takeOrderNumber(prisma),
        userId,
        grandTotal: 120,
        currency: 'GHS',
        pricingVersion: 0,
        paymentMethod: 'ONLINE',
        status: 'CONFIRMED',
        contactPhone: '+233244500001',
        contactEmail: 'buyer@support.test',
      },
    });

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    await resetDb(prisma);
    await seedMinimal(prisma);
    managerToken = await signInAdmin(app);
    customerToken = await signInUser(app);
    otherToken = (await signUpUser(app, { email: 'other@support.test', password: 'Str0ng!Passw0rd', name: 'Kofi' }))
      .accessToken;
    supportToken = await staffMember('support-desk@support.test', 'SUPPORT');
    cashierToken = await staffMember('cashier-desk@support.test', 'CASHIER');
    const order = await createOrder('seed_user');
    ({ id: orderId, orderNumber } = order);
    const other = await prisma.user.findUniqueOrThrow({ where: { email: 'other@support.test' } });
    otherOrderId = (await createOrder(other.id)).id;
  });

  afterAll(() => app.close());

  it('lets a customer open a thread about their own order; another customer’s order is NOT_FOUND', async () => {
    const open = (token: string | undefined, order: string | null, subject = '"  Where is my order?  "') =>
      gql(
        `mutation { openSupportThread(input: { ${order ? `orderId: "${order}", ` : ''}subject: ${subject}, body: " It has been a week. " }) { ${THREAD_FIELDS} messages { authorType staffDisplayName body } } }`,
        token,
      );

    expect(codeOf(await open(undefined, orderId))).toBe('UNAUTHENTICATED');
    expect(codeOf(await open(managerToken, orderId))).toBe('FORBIDDEN');
    expect(codeOf(await open(customerToken, otherOrderId))).toBe('NOT_FOUND');
    expect(codeOf(await open(customerToken, orderId, '"Hi"'))).toBe('BAD_USER_INPUT');

    const opened = await open(customerToken, orderId);
    expect(opened.errors).toBeUndefined();
    expect(opened.data!.openSupportThread).toMatchObject({
      orderId,
      orderNumber,
      subject: 'Where is my order?',
      status: 'OPEN',
      hasUnreadReply: false,
      closedAt: null,
      customer: { displayName: 'Regular U.' },
      messages: [{ authorType: 'CUSTOMER', staffDisplayName: null, body: 'It has been a week.' }],
    });
    threadId = opened.data!.openSupportThread.id;

    const general = await open(customerToken, null, '"Do you deliver to Kumasi?"');
    expect(general.data!.openSupportThread).toMatchObject({ orderId: null, orderNumber: null, status: 'OPEN' });
  });

  it('keeps threads to their customer: another customer gets NOT_FOUND on read, write and close', async () => {
    const mine = await gql(`{ mySupportThreads { id subject } }`, customerToken);
    expect(mine.data!.mySupportThreads.map((t: { subject: string }) => t.subject)).toEqual([
      'Do you deliver to Kumasi?',
      'Where is my order?',
    ]);
    expect((await gql(`{ mySupportThreads { id } }`, otherToken)).data!.mySupportThreads).toEqual([]);
    expect(codeOf(await gql(`{ mySupportThread(threadId: "${threadId}") { id } }`, otherToken))).toBe('NOT_FOUND');
    expect(
      codeOf(
        await gql(`mutation { sendSupportMessage(input: { threadId: "${threadId}", body: "Hi" }) { id } }`, otherToken),
      ),
    ).toBe('NOT_FOUND');
    expect(codeOf(await gql(`mutation { closeMySupportThread(threadId: "${threadId}") { id } }`, otherToken))).toBe(
      'NOT_FOUND',
    );
    expect(codeOf(await gql(`mutation { markSupportThreadRead(threadId: "${threadId}") { id } }`, otherToken))).toBe(
      'NOT_FOUND',
    );
  });

  it('shows staff with support.message the open queue, oldest waiting first; others are refused', async () => {
    const queue = (token: string) => gql(`{ supportThreads { id subject customerId } }`, token);

    expect(codeOf(await queue(customerToken))).toBe('FORBIDDEN');
    expect(codeOf(await queue(cashierToken))).toBe('FORBIDDEN');
    const forSupport = await queue(supportToken);
    expect(forSupport.errors).toBeUndefined();
    expect(forSupport.data!.supportThreads.map((t: { subject: string }) => t.subject)).toEqual([
      'Where is my order?',
      'Do you deliver to Kumasi?',
    ]);
    expect(forSupport.data!.supportThreads[0].customerId).toBe('seed_user');
    expect((await queue(managerToken)).data!.supportThreads).toHaveLength(2);
    const byOrder = await gql(`{ supportThreads(orderId: "${orderId}") { id } }`, supportToken);
    expect(byOrder.data!.supportThreads).toEqual([{ id: threadId }]);
    // The customer cannot read staff-only fields of their own thread.
    expect(codeOf(await gql(`{ mySupportThread(threadId: "${threadId}") { customerId } }`, customerToken))).toBe(
      'FORBIDDEN',
    );
  });

  it('records a staff reply (audited, outbox event) the customer reads under a first name only', async () => {
    const reply = (token: string) =>
      gql(
        `mutation { replyToSupportThread(input: { threadId: "${threadId}", body: " It ships today. " }) { status hasUnreadReply } }`,
        token,
      );

    expect(codeOf(await reply(customerToken))).toBe('FORBIDDEN');
    expect(codeOf(await reply(cashierToken))).toBe('FORBIDDEN');
    const replied = await reply(supportToken);
    expect(replied.errors).toBeUndefined();
    expect(replied.data!.replyToSupportThread).toEqual({ status: 'AWAITING_CUSTOMER', hasUnreadReply: true });

    const read = await gql(
      `{ mySupportThread(threadId: "${threadId}") { status hasUnreadReply messages { authorType staffDisplayName body } } }`,
      customerToken,
    );
    expect(read.data!.mySupportThread).toEqual({
      status: 'AWAITING_CUSTOMER',
      hasUnreadReply: true,
      messages: [
        { authorType: 'CUSTOMER', staffDisplayName: null, body: 'It has been a week.' },
        { authorType: 'STAFF', staffDisplayName: 'Ama', body: 'It ships today.' },
      ],
    });
    expect(JSON.stringify(read)).not.toContain('support-desk@support.test');
    expect(
      codeOf(await gql(`{ mySupportThread(threadId: "${threadId}") { messages { staffId } } }`, customerToken)),
    ).toBe('FORBIDDEN');

    const events = await prisma.outboxEvent.findMany({ where: { type: 'support.thread_replied.v1' } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ aggregateId: threadId, payload: { threadId } });
    const audits = await prisma.auditLog.findMany({ where: { entity: 'SupportThread', entityId: threadId } });
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits[0].details)).not.toContain('It ships today');

    const marked = await gql(
      `mutation { markSupportThreadRead(threadId: "${threadId}") { hasUnreadReply customerReadAt } }`,
      customerToken,
    );
    expect(marked.data!.markSupportThreadRead).toEqual({ hasUnreadReply: false, customerReadAt: expect.any(String) });
    expect(
      (await gql(`{ supportThreads(status: AWAITING_CUSTOMER) { id } }`, supportToken)).data!.supportThreads,
    ).toEqual([{ id: threadId }]);
  });

  it('closes and reopens (audited); a closed thread refuses staff replies and reopens on a customer message', async () => {
    const closed = await gql(
      `mutation { closeSupportThread(threadId: "${threadId}") { status closedAt } }`,
      supportToken,
    );
    expect(closed.data!.closeSupportThread).toEqual({ status: 'CLOSED', closedAt: expect.any(String) });
    expect(
      reasonOf(
        await gql(
          `mutation { replyToSupportThread(input: { threadId: "${threadId}", body: "One more thing" }) { id } }`,
          supportToken,
        ),
      ),
    ).toBe('SUPPORT_THREAD_CLOSED');
    expect(
      reasonOf(await gql(`mutation { closeMySupportThread(threadId: "${threadId}") { id } }`, customerToken)),
    ).toBe('SUPPORT_THREAD_CLOSED');

    const reopened = await gql(`mutation { reopenSupportThread(threadId: "${threadId}") { status } }`, supportToken);
    expect(reopened.data!.reopenSupportThread).toEqual({ status: 'OPEN' });
    expect(reasonOf(await gql(`mutation { reopenSupportThread(threadId: "${threadId}") { id } }`, supportToken))).toBe(
      'SUPPORT_THREAD_NOT_CLOSED',
    );

    const closedByCustomer = await gql(
      `mutation { closeMySupportThread(threadId: "${threadId}") { status } }`,
      customerToken,
    );
    expect(closedByCustomer.data!.closeMySupportThread).toEqual({ status: 'CLOSED' });
    const written = await gql(
      `mutation { sendSupportMessage(input: { threadId: "${threadId}", body: "Still not here" }) { status closedAt messages(first: 10) { body } } }`,
      customerToken,
    );
    expect(written.data!.sendSupportMessage).toEqual({
      status: 'OPEN',
      closedAt: null,
      messages: [{ body: 'It has been a week.' }, { body: 'It ships today.' }, { body: 'Still not here' }],
    });
    expect(
      await prisma.auditLog.count({ where: { entity: 'SupportThread', entityId: threadId, action: 'STATUS_CHANGE' } }),
    ).toBe(2);
  });

  itWhereGuarded('keeps messages append-only', async () => {
    await expect(prisma.supportMessage.updateMany({ where: { threadId }, data: { body: 'edited' } })).rejects.toThrow(
      /append-only/,
    );
    await expect(prisma.supportMessage.deleteMany({ where: { threadId } })).rejects.toThrow(/append-only/);
  });

  it('removes the messages with the thread', async () => {
    expect(await prisma.supportMessage.count({ where: { threadId } })).toBeGreaterThan(0);
    await prisma.supportThread.delete({ where: { id: threadId } });
    expect(await prisma.supportMessage.count({ where: { threadId } })).toBe(0);
  });
});
