import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestApp } from '../helpers/app.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { resetDb, seedMinimal } from '../helpers/db.helper';
import { signInAdmin, signInUser, signUpUser } from '../helpers/auth.helper';

type GqlBody = {
  data?: Record<string, any>;
  errors?: { message: string; extensions?: { code?: string; reason?: string } }[];
};

const PICKUP = 'counter_pickup_osu';
const SHOP_STOCK = 20;

const RECEIPT_FIELDS = `orderNumber storeLegalName storeTin storeAddress customerName
  lines { productName sku quantity unitPrice { amount } lineTotal { amount } tax { amount } }
  taxes { name rate amount { amount } }
  subtotal { amount } taxTotal { amount } grandTotal { amount }
  paymentMethod paymentReference amountTendered { amount } change { amount } html`;

// P10-W.1 on real Postgres: a cashier sells to a customer standing in the shop; the sale is priced by the checkout
// engine, paid at once in cash or mobile money, takes the stock off the shop's location and ends COMPLETED.
describe('Counter sales (P10-W.1, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let cashier: { id: string; token: string };
  let supportToken: string;
  let customerToken: string;
  let shopId: string;
  let variantId: string;
  let momoSeq = 0;

  const gql = async (query: string, token: string, variables?: Record<string, unknown>): Promise<GqlBody> =>
    (await gqlRequest(app, query, variables, token).expect(200)).body as GqlBody;
  const codeOf = (body: GqlBody) => body.errors?.[0]?.extensions?.code;
  const reasonOf = (body: GqlBody) => body.errors?.[0]?.extensions?.reason;

  const staffMember = async (email: string, roleKey: string): Promise<{ id: string; token: string }> => {
    const { accessToken } = await signUpUser(app, { email, password: 'Str0ng!Passw0rd', name: email.split('@')[0] });
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    const [store, role] = await Promise.all([
      prisma.store.findFirstOrThrow(),
      prisma.staffRole.findUniqueOrThrow({ where: { key: roleKey } }),
    ]);
    await prisma.storeMembership.create({ data: { userId: user.id, storeId: store.id, roleId: role.id } });
    return { id: user.id, token: accessToken };
  };

  const quote = (input: Record<string, unknown>, token = cashier.token) =>
    gql(
      `query($input: CounterSaleQuoteInput!) { counterSaleQuote(input: $input) {
        quoteHash grandTotal { amount } taxTotal { amount } lines { lineIndex variantId quantity } } }`,
      token,
      { input: { pickupLocationId: PICKUP, ...input } },
    );

  const record = (
    input: Record<string, unknown>,
    token = cashier.token,
    receipt = `receipt { ${RECEIPT_FIELDS} cashierName }`,
  ) =>
    gql(
      `mutation($input: RecordCounterSaleInput!) { recordCounterSale(input: $input) {
        id orderNumber status paymentMethod fulfillmentType stockLocationId grandTotal { amount } ${receipt} } }`,
      token,
      { input: { pickupLocationId: PICKUP, ...input } },
    );

  const sell = async (
    lines: { variantId: string; quantity: number }[],
    payment: Record<string, unknown>,
    extra: Record<string, unknown> = {},
    walkIn: Record<string, unknown> = {},
  ) => {
    const priced = await quote({ lines, ...extra });
    expect(priced.errors).toBeUndefined();
    const body = await record({
      lines,
      quoteHash: priced.data!.counterSaleQuote.quoteHash,
      ...payment,
      ...extra,
      ...walkIn,
    });
    expect(body.errors).toBeUndefined();
    return body.data!.recordCounterSale as Record<string, any>;
  };

  const levelAt = async (locationId: string) =>
    (await prisma.stockLevel.findUnique({
      where: { variantId_locationId: { variantId, locationId } },
      select: { onHand: true, reserved: true },
    })) ?? { onHand: 0, reserved: 0 };

  const nextMomoRef = () => `MP${Date.now()}${(momoSeq += 1)}`;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    await resetDb(prisma);
    await seedMinimal(prisma);
    await prisma.tax.create({ data: { id: 'counter_vat', name: 'VAT', rate: '0.15' } });
    await prisma.store.updateMany({
      data: {
        legalName: 'Emma Retail Ltd',
        tin: 'C0012345678',
        addressStreet: '1 Oxford St',
        addressCity: 'Accra',
        addressRegion: 'GREATER_ACCRA',
      },
    });
    await prisma.product.create({
      data: {
        id: 'counter_prod',
        name: 'Counter <Speaker>',
        images: [],
        isTaxable: true,
        status: 'PUBLISHED',
        variants: {
          create: { id: 'counter_var', sku: 'CTR-001', price: 115, basePrice: 115, lowStockThreshold: 0 },
        },
      },
    });
    variantId = 'counter_var';
    await prisma.pickupLocation.create({
      data: {
        id: PICKUP,
        name: 'Osu shop',
        address: '1 Oxford St',
        city: 'Accra',
        region: 'GREATER_ACCRA',
        country: 'Ghana',
      },
    });

    adminToken = await signInAdmin(app);
    customerToken = await signInUser(app);
    cashier = await staffMember('cashier-walkin@test.local', 'CASHIER');
    supportToken = (await staffMember('support-walkin@test.local', 'SUPPORT')).token;

    const created = await gql(
      'mutation { createStockLocation(input: { name: "Osu shop floor", type: BRANCH }) { id } }',
      adminToken,
    );
    expect(created.errors).toBeUndefined();
    shopId = created.data!.createStockLocation.id as string;
    const listed = await gql(
      `mutation { setPickupLocationFulfilmentLocations(pickupLocationId: "${PICKUP}", input: { locationIds: ["${shopId}"] }) { id } }`,
      adminToken,
    );
    expect(listed.errors).toBeUndefined();
    const restocked = await gql(
      `mutation { restockVariant(input: { variantId: "${variantId}", quantity: ${SHOP_STOCK}, locationId: "${shopId}" }) { id } }`,
      adminToken,
    );
    expect(restocked.errors).toBeUndefined();
  });

  afterAll(() => app.close());

  it('sells for cash with change: COMPLETED at once, stock off the shop location, cash collected by the cashier, audited', async () => {
    const before = await levelAt(shopId);

    const sale = await sell(
      [{ variantId, quantity: 2 }],
      { paymentMethod: 'CASH', amountTendered: '250.00' },
      {},
      { walkInName: 'Kojo Walk-in' },
    );

    expect(sale).toMatchObject({
      status: 'COMPLETED',
      paymentMethod: 'IN_STORE',
      fulfillmentType: 'PICKUP',
      stockLocationId: shopId,
      grandTotal: { amount: '230.00' },
    });
    expect(sale.receipt).toMatchObject({
      orderNumber: sale.orderNumber,
      storeLegalName: 'Emma Retail Ltd',
      storeTin: 'C0012345678',
      customerName: 'Kojo Walk-in',
      cashierName: 'cashier-walkin',
      lines: [
        {
          productName: 'Counter <Speaker>',
          sku: 'CTR-001',
          quantity: 2,
          unitPrice: { amount: '115.00' },
          lineTotal: { amount: '230.00' },
          tax: { amount: '30.00' },
        },
      ],
      taxes: [{ name: 'VAT', amount: { amount: '30.00' } }],
      taxTotal: { amount: '30.00' },
      grandTotal: { amount: '230.00' },
      paymentMethod: 'CASH',
      amountTendered: { amount: '250.00' },
      change: { amount: '20.00' },
    });
    expect(sale.receipt.storeAddress).toContain('1 Oxford St');
    expect(sale.receipt.html).toContain('Counter &lt;Speaker&gt;');
    expect(sale.receipt.html).not.toContain('Counter <Speaker>');
    expect(sale.receipt.html).toContain('cashier-walkin');

    const order = await prisma.order.findUniqueOrThrow({
      where: { id: sale.id },
      select: {
        userId: true,
        placedById: true,
        contactName: true,
        contactPhone: true,
        shipments: { select: { status: true } },
      },
    });
    expect(order).toMatchObject({
      userId: null,
      placedById: cashier.id,
      contactName: 'Kojo Walk-in',
      contactPhone: null,
    });
    expect(order.shipments).toEqual([{ status: 'DELIVERED' }]);
    expect(await levelAt(shopId)).toEqual({ onHand: before.onHand - 2, reserved: 0 });
    expect(
      await prisma.stockMovement.findMany({
        where: { refType: 'Order', refId: sale.id, reason: 'SALE' },
        select: { locationId: true, onHandDelta: true, reservedDelta: true },
      }),
    ).toEqual([{ locationId: shopId, onHandDelta: -2, reservedDelta: -2 }]);
    const collection = await prisma.cashCollection.findFirstOrThrow({ where: { orderId: sale.id } });
    expect(collection).toMatchObject({ riderId: cashier.id, recordedById: cashier.id });
    expect(collection.amount.toFixed(2)).toBe('230.00');
    expect(collection.amountTendered?.toFixed(2)).toBe('250.00');
    expect(
      await prisma.auditLog.count({
        where: { entity: 'Order', entityId: sale.id, action: 'CREATE', userId: cashier.id },
      }),
    ).toBe(1);
  });

  it('puts the cashier’s takings in the cash report until they are remitted', async () => {
    const from = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const to = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    const report = await gql(
      `{ codCashReport(input: { from: "${from}", to: "${to}", riderId: "${cashier.id}" }) {
        riders { riderId collectionsCount collectedTotal { amount } outstandingCount } } }`,
      adminToken,
    );

    expect(report.errors).toBeUndefined();
    expect(report.data!.codCashReport.riders).toEqual([
      { riderId: cashier.id, collectionsCount: 1, collectedTotal: { amount: '230.00' }, outstandingCount: 1 },
    ]);
  });

  it('sells for mobile money with the payer’s reference, and refuses the same reference twice', async () => {
    const reference = nextMomoRef();

    const sale = await sell([{ variantId, quantity: 1 }], {
      paymentMethod: 'MOBILE_MONEY',
      mobileMoneyReference: reference,
    });
    const priced = await quote({ lines: [{ variantId, quantity: 1 }] });
    const again = await record({
      lines: [{ variantId, quantity: 1 }],
      quoteHash: priced.data!.counterSaleQuote.quoteHash,
      paymentMethod: 'MOBILE_MONEY',
      mobileMoneyReference: reference,
    });

    expect(sale.status).toBe('COMPLETED');
    expect(sale.receipt).toMatchObject({
      paymentMethod: 'MOBILE_MONEY',
      paymentReference: reference,
      amountTendered: null,
      change: null,
    });
    expect(await prisma.cashCollection.count({ where: { orderId: sale.id } })).toBe(0);
    expect(
      await prisma.paymentAttempt.findFirstOrThrow({
        where: { intent: { orderId: sale.id } },
        select: { provider: true, status: true },
      }),
    ).toEqual({ provider: 'IN_STORE', status: 'CAPTURED' });
    expect([codeOf(again), reasonOf(again)]).toEqual(['CONFLICT', 'MOBILE_MONEY_REFERENCE_USED']);
  });

  it('refuses a reference already used whatever its case or spacing, and stores it normalised (UAT-091)', async () => {
    const reference = `UAT3MOMO${Date.now()}`;
    const lines = [{ variantId, quantity: 1 }];

    const sale = await sell(lines, {
      paymentMethod: 'MOBILE_MONEY',
      mobileMoneyReference: ` ${reference.toLowerCase()} `,
    });
    const priced = await quote({ lines });
    const again = await record({
      lines,
      quoteHash: priced.data!.counterSaleQuote.quoteHash,
      paymentMethod: 'MOBILE_MONEY',
      mobileMoneyReference: `${reference.slice(0, 4)} ${reference.slice(4)}`,
    });

    expect([codeOf(again), reasonOf(again)]).toEqual(['CONFLICT', 'MOBILE_MONEY_REFERENCE_USED']);
    expect(sale.receipt.paymentReference).toBe(reference);
    expect((await prisma.paymentAttempt.findFirstOrThrow({ where: { intent: { orderId: sale.id } } })).reference).toBe(
      `momo:${reference}`,
    );
  });

  it('records a sale once per idempotency key, also when the two calls race (UAT-090)', async () => {
    const lines = [{ variantId, quantity: 1 }];
    const priced = await quote({ lines });
    const input = { lines, quoteHash: priced.data!.counterSaleQuote.quoteHash, paymentMethod: 'CASH' };
    const before = { orders: await prisma.order.count(), level: await levelAt(shopId) };

    const [first, second] = await Promise.all([
      record({ ...input, idempotencyKey: 'till-1-sale-0001' }),
      record({ ...input, idempotencyKey: 'till-1-sale-0001' }),
    ]);
    const third = await record({ ...input, idempotencyKey: 'till-1-sale-0001' });

    expect([first.errors, second.errors, third.errors]).toEqual([undefined, undefined, undefined]);
    const id = first.data!.recordCounterSale.id as string;
    expect(second.data!.recordCounterSale.id).toBe(id);
    expect(third.data!.recordCounterSale).toMatchObject({ id, status: 'COMPLETED' });
    expect(await prisma.order.count()).toBe(before.orders + 1);
    expect(await prisma.cashCollection.count({ where: { orderId: id } })).toBe(1);
    expect(await levelAt(shopId)).toEqual({ onHand: before.level.onHand - 1, reserved: 0 });
    const other = await staffMember('cashier-two@test.local', 'CASHIER');
    const otherTill = await record({ ...input, idempotencyKey: 'till-1-sale-0001' }, other.token);
    expect(otherTill.errors).toBeUndefined();
    expect(otherTill.data!.recordCounterSale.id).not.toBe(id);
  });

  it('refuses a stale quote, too little cash and a mobile money sale without a reference', async () => {
    const lines = [{ variantId, quantity: 1 }];
    const priced = await quote({ lines });
    const quoteHash = priced.data!.counterSaleQuote.quoteHash as string;

    const stale = await record({ lines, quoteHash: 'f'.repeat(64), paymentMethod: 'CASH' });
    const short = await record({ lines, quoteHash, paymentMethod: 'CASH', amountTendered: '100.00' });
    const noRef = await record({ lines, quoteHash, paymentMethod: 'MOBILE_MONEY' });

    expect([codeOf(stale), reasonOf(stale)]).toEqual(['CONFLICT', 'QUOTE_CHANGED']);
    expect([codeOf(short), reasonOf(short)]).toEqual(['BAD_REQUEST', 'CASH_TENDERED_TOO_LOW']);
    expect([codeOf(noRef), reasonOf(noRef)]).toEqual(['BAD_REQUEST', 'MOBILE_MONEY_REFERENCE_REQUIRED']);
  });

  it('refuses a serial-tracked line without serials in sale terms, before building the sale (UAT-096)', async () => {
    await prisma.product.create({
      data: {
        id: 'counter_phone',
        name: 'itel A70',
        images: [],
        isTaxable: true,
        status: 'PUBLISHED',
        trackSerials: true,
        serialFormat: 'FREE_TEXT',
        variants: { create: { id: 'counter_phone_var', sku: 'CTR-PHONE', price: 900, basePrice: 900 } },
      },
    });
    const orders = await prisma.order.count();

    const missing = await record({
      lines: [
        { variantId, quantity: 1 },
        { variantId: 'counter_phone_var', quantity: 1 },
      ],
      quoteHash: 'a'.repeat(64),
      paymentMethod: 'CASH',
    });
    const untracked = await record({
      lines: [{ variantId, quantity: 1, serials: ['NOT-A-PHONE'] }],
      quoteHash: 'a'.repeat(64),
      paymentMethod: 'CASH',
    });

    expect([codeOf(missing), reasonOf(missing)]).toEqual(['BAD_REQUEST', 'COUNTER_SALE_SERIALS_REQUIRED']);
    expect(missing.errors![0].message).toBe('Line 2 (itel A70) needs 1 serial: scan them before the sale');
    expect([codeOf(untracked), reasonOf(untracked)]).toEqual(['BAD_REQUEST', 'COUNTER_SALE_SERIALS_NOT_TRACKED']);
    expect(untracked.errors![0].message).toBe(
      'Line 1 (Counter <Speaker>) is not serial-tracked: sell it without serials',
    );
    expect(await prisma.order.count()).toBe(orders);
  });

  it('splits the VAT on the line: 2 x 59.00 at 15% carry 15.39, not 7.70 x 2 (UAT-096)', async () => {
    await prisma.product.create({
      data: {
        id: 'counter_cable',
        name: 'USB-C cable',
        images: [],
        isTaxable: true,
        status: 'PUBLISHED',
        variants: { create: { id: 'counter_cable_var', sku: 'CTR-CABLE', price: 59, basePrice: 59 } },
      },
    });
    const restocked = await gql(
      `mutation { restockVariant(input: { variantId: "counter_cable_var", quantity: 5, locationId: "${shopId}" }) { id } }`,
      adminToken,
    );
    expect(restocked.errors).toBeUndefined();

    const priced = await quote({ lines: [{ variantId: 'counter_cable_var', quantity: 2 }] });

    expect(priced.errors).toBeUndefined();
    expect(priced.data!.counterSaleQuote).toMatchObject({
      grandTotal: { amount: '118.00' },
      taxTotal: { amount: '15.39' },
    });
  });

  it('refuses more than the shop holds and writes nothing', async () => {
    const level = await levelAt(shopId);
    const orders = await prisma.order.count();
    const lines = [{ variantId, quantity: level.onHand + 1 }];

    const priced = await quote({ lines });
    const recorded = await record({ lines, quoteHash: 'a'.repeat(64), paymentMethod: 'CASH' });

    expect(codeOf(priced)).toBe('BAD_REQUEST');
    expect(codeOf(recorded)).toBe('BAD_REQUEST');
    expect(await prisma.order.count()).toBe(orders);
    expect(await levelAt(shopId)).toEqual(level);
  });

  it('sells to a signed-in customer, who sees the receipt on their order without the cashier', async () => {
    const sale = await sell([{ variantId, quantity: 1 }], { paymentMethod: 'CASH' }, { customerId: 'seed_user' });

    const own = await gql(`{ order(orderId: "${sale.id}") { status receipt { ${RECEIPT_FIELDS} } } }`, customerToken);
    const cashierField = await gql(`{ order(orderId: "${sale.id}") { receipt { cashierName } } }`, customerToken);

    expect(own.errors).toBeUndefined();
    expect(own.data!.order.status).toBe('COMPLETED');
    expect(own.data!.order.receipt).toMatchObject({
      customerName: 'Regular User',
      paymentMethod: 'CASH',
      amountTendered: { amount: '115.00' },
      change: { amount: '0.00' },
    });
    expect(own.data!.order.receipt.html).not.toContain('cashier-walkin');
    expect(codeOf(cashierField)).toBe('FORBIDDEN');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: sale.id } })).userId).toBe('seed_user');
  });

  it('numbers each paid order with the next invoice number, without gaps (P10-O.5)', async () => {
    const first = await sell([{ variantId, quantity: 1 }], { paymentMethod: 'CASH' });
    const second = await sell([{ variantId, quantity: 1 }], { paymentMethod: 'CASH' });
    const invoice = async (orderId: string) =>
      (
        await gql(
          `{ viewOrder(id: "${orderId}") { receipt { invoiceNumber placedAt discounts { label } html } } }`,
          adminToken,
        )
      ).data!.viewOrder.receipt as { invoiceNumber: number; placedAt: string; html: string };

    const [a, b] = [await invoice(first.id), await invoice(second.id)];

    expect(b.invoiceNumber).toBe(a.invoiceNumber + 1);
    expect(a.placedAt).toEqual(expect.any(String));
    expect(a.html).toContain(`Invoice no. ${a.invoiceNumber}`);
    const store = await prisma.store.findFirstOrThrow();
    expect(store.nextInvoiceNumber).toBe(b.invoiceNumber + 1);
  });

  it('buys a past order again: its lines go back in the cart, the ones no longer sold are listed (P10-O.5)', async () => {
    const sale = await sell([{ variantId, quantity: 1 }], { paymentMethod: 'CASH' }, { customerId: 'seed_user' });
    await prisma.cartItem.deleteMany({ where: { cart: { userId: 'seed_user' } } });
    const buyAgain = (orderId: string, token = customerToken) =>
      gql(
        `mutation { buyAgain(orderId: "${orderId}") {
          cart { items { variantId quantity } } added { variantId quantity } skipped { variantId sku reason } } }`,
        token,
      );

    const again = await buyAgain(sale.id);
    await prisma.product.update({ where: { id: 'counter_prod' }, data: { status: 'DRAFT' } });
    const offSale = await buyAgain(sale.id);
    await prisma.product.update({ where: { id: 'counter_prod' }, data: { status: 'PUBLISHED' } });
    const other = await signUpUser(app, { email: 'buyer-two@test.local', password: 'Str0ng!Passw0rd', name: 'Two' });
    const notTheirs = await buyAgain(sale.id, other.accessToken);

    expect(again.errors).toBeUndefined();
    expect(again.data!.buyAgain).toEqual({
      cart: { items: [{ variantId, quantity: 1 }] },
      added: [{ variantId, quantity: 1 }],
      skipped: [],
    });
    expect(offSale.data!.buyAgain.added).toEqual([]);
    expect(offSale.data!.buyAgain.skipped).toEqual([{ variantId, sku: 'CTR-001', reason: expect.any(String) }]);
    expect(codeOf(notTheirs)).toBe('NOT_FOUND');
    await prisma.cartItem.deleteMany({ where: { cart: { userId: 'seed_user' } } });
  });

  it('refuses staff without order.counter_sale and customers', async () => {
    const lines = [{ variantId, quantity: 1 }];
    const results = [
      await quote({ lines }, supportToken),
      await quote({ lines }, customerToken),
      await record({ lines, quoteHash: 'a'.repeat(64), paymentMethod: 'CASH' }, supportToken, ''),
      await record({ lines, quoteHash: 'a'.repeat(64), paymentMethod: 'CASH' }, customerToken, ''),
    ];

    expect(results.map(codeOf)).toEqual(['FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN']);
  });

  it('refunds counter sales as cash handed back, for cash and for mobile money', async () => {
    const cash = await sell([{ variantId, quantity: 2 }], { paymentMethod: 'CASH' });
    const momo = await sell([{ variantId, quantity: 1 }], {
      paymentMethod: 'MOBILE_MONEY',
      mobileMoneyReference: nextMomoRef(),
    });
    const refund = async (orderId: string, key: string) => {
      const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId } });
      return gql(
        `mutation($input: RefundOrderInput!) { refundOrder(input: $input) { status method amount { amount } } }`,
        adminToken,
        { input: { orderId, idempotencyKey: key, reason: 'DAMAGED', lines: [{ orderItemId: item.id, quantity: 1 }] } },
      );
    };

    const cashRefund = await refund(cash.id, `counter-cash-${cash.id}`);
    const momoRefund = await refund(momo.id, `counter-momo-${momo.id}`);

    expect(cashRefund.errors).toBeUndefined();
    expect(momoRefund.errors).toBeUndefined();
    expect(cashRefund.data!.refundOrder).toEqual({ status: 'PROCESSED', method: 'CASH', amount: { amount: '115.00' } });
    expect(momoRefund.data!.refundOrder).toEqual({ status: 'PROCESSED', method: 'CASH', amount: { amount: '115.00' } });
    expect((await prisma.paymentIntent.findUniqueOrThrow({ where: { orderId: cash.id } })).status).toBe(
      'PARTIALLY_REFUNDED',
    );
    expect((await prisma.paymentIntent.findUniqueOrThrow({ where: { orderId: momo.id } })).status).toBe('REFUNDED');
  });

  it('takes cash refunded at the counter off the till: unremitted cash, report and remittance net it (UAT-093)', async () => {
    const till = await staffMember('cashier-till@test.local', 'CASHIER');
    const lines = [{ variantId, quantity: 2 }];
    const priced = await quote({ lines });
    const recorded = await record(
      { lines, quoteHash: priced.data!.counterSaleQuote.quoteHash, paymentMethod: 'CASH' },
      till.token,
    );
    expect(recorded.errors).toBeUndefined();
    const sale = recorded.data!.recordCounterSale as { id: string };
    const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId: sale.id } });
    const refund = await gql(
      `mutation($input: RefundOrderInput!) { refundOrder(input: $input) { id status method amount { amount } } }`,
      adminToken,
      {
        input: {
          orderId: sale.id,
          idempotencyKey: `till-refund-${sale.id}`,
          reason: 'DAMAGED',
          lines: [{ orderItemId: item.id, quantity: 1 }],
          paidOutById: till.id,
        },
      },
    );
    expect(refund.errors).toBeUndefined();
    expect(refund.data!.refundOrder).toMatchObject({
      status: 'PROCESSED',
      method: 'CASH',
      amount: { amount: '115.00' },
    });

    const unremitted = await gql(
      `{ unremittedCash(riderId: "${till.id}") {
        collections { id } refundPayouts { id refundId orderId paidOutById amount { amount } }
        collectedTotal { amount } paidOutTotal { amount } expectedAmount { amount } } }`,
      adminToken,
    );
    expect(unremitted.errors).toBeUndefined();
    const cash = unremitted.data!.unremittedCash;
    expect(cash).toMatchObject({
      collectedTotal: { amount: '230.00' },
      paidOutTotal: { amount: '115.00' },
      expectedAmount: { amount: '115.00' },
      refundPayouts: [
        { refundId: refund.data!.refundOrder.id, orderId: sale.id, paidOutById: till.id, amount: { amount: '115.00' } },
      ],
    });

    const from = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const to = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const report = await gql(
      `{ codCashReport(input: { from: "${from}", to: "${to}", riderId: "${till.id}" }) {
        riders { collectedTotal { amount } paidOutCount paidOutTotal { amount } outstandingTotal { amount } } } }`,
      adminToken,
    );
    expect(report.errors).toBeUndefined();
    expect(report.data!.codCashReport.riders).toEqual([
      {
        collectedTotal: { amount: '230.00' },
        paidOutCount: 1,
        paidOutTotal: { amount: '115.00' },
        outstandingTotal: { amount: '115.00' },
      },
    ]);

    const remit = (payoutIds: string[]) =>
      gql(
        `mutation($input: RecordCashRemittanceInput!) { recordCashRemittance(input: $input) {
          expectedAmount { amount } discrepancy discrepancyKind refundPayouts { id remittanceId } } }`,
        adminToken,
        {
          input: {
            riderId: till.id,
            amount: '115.00',
            collectionIds: cash.collections.map(({ id }: { id: string }) => id),
            refundPayoutIds: payoutIds,
          },
        },
      );
    const payoutIds = cash.refundPayouts.map(({ id }: { id: string }) => id);
    const remitted = await remit(payoutIds);
    const again = await gql(
      `mutation($input: RecordCashRemittanceInput!) { recordCashRemittance(input: $input) { id } }`,
      adminToken,
      { input: { riderId: till.id, amount: '0', collectionIds: [], refundPayoutIds: payoutIds } },
    );

    expect(remitted.errors).toBeUndefined();
    expect(remitted.data!.recordCashRemittance).toMatchObject({
      expectedAmount: { amount: '115.00' },
      discrepancy: '0.00',
      discrepancyKind: null,
      refundPayouts: [{ id: payoutIds[0], remittanceId: expect.any(String) }],
    });
    expect([codeOf(again), reasonOf(again)]).toEqual(['CONFLICT', 'PAYOUT_ALREADY_REMITTED']);
    const after = await gql(`{ unremittedCash(riderId: "${till.id}") { expectedAmount { amount } } }`, adminToken);
    expect(after.data!.unremittedCash.expectedAmount).toEqual({ amount: '0.00' });
  });

  it('refuses a payer who is not active staff and a payer for a provider refund', async () => {
    const sale = await sell([{ variantId, quantity: 1 }], { paymentMethod: 'CASH' });
    const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId: sale.id } });
    const refused = await gql(`mutation($input: RefundOrderInput!) { refundOrder(input: $input) { id } }`, adminToken, {
      input: {
        orderId: sale.id,
        idempotencyKey: `bad-payer-${sale.id}`,
        reason: 'DAMAGED',
        lines: [{ orderItemId: item.id, quantity: 1 }],
        paidOutById: 'seed_user',
      },
    });

    expect([codeOf(refused), reasonOf(refused)]).toEqual(['BAD_REQUEST', 'PAYER_NOT_STAFF']);
    expect(await prisma.refund.count({ where: { idempotencyKey: `staff:bad-payer-${sale.id}` } })).toBe(0);
  });
});
