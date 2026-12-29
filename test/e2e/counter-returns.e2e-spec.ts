import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestApp } from '../helpers/app.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { resetDb, seedMinimal } from '../helpers/db.helper';
import { signInAdmin, signUpUser } from '../helpers/auth.helper';
import { insertProduct } from '../helpers/catalogue.helper';

type GqlBody = {
  data?: Record<string, any>;
  errors?: { message: string; extensions?: { code?: string; reason?: string } }[];
};

const PICKUP = 'cr_pickup_osu';
const RETURN_FIELDS = `id status userId policyOverrideReason
  lines { orderItemId quantity receivedQuantity restockQuantity writeOffQuantity }`;

// P11-O.1 on real Postgres: a walk-in counter sale is returned or voided at the counter by the cashier, with its
// stock back on the shelf, a cash refund paid out of the till and a credit note; its receipt shows each serial sold
// and the shop's address when the store has none.
describe('Counter sale returns, voids, serials and credit notes (P11-O.1, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let cashier: { id: string; token: string };
  let shopId: string;
  let serialSeq = 0;

  const gql = async (query: string, token: string, variables?: Record<string, unknown>): Promise<GqlBody> =>
    (await gqlRequest(app, query, variables, token).expect(200)).body as GqlBody;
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

  const product = async (id: string, serials: boolean) => {
    await insertProduct(prisma, {
      id: `${id}_prod`,
      name: `Product ${id}`,
      images: [],
      status: 'PUBLISHED',
      ...(serials && { trackSerials: true, serialFormat: 'FREE_TEXT' as const, warrantyMonths: 12 }),
      variants: { create: { id, sku: id.toUpperCase(), price: 115, basePrice: 115, lowStockThreshold: 0 } },
    });
    const units = serials ? Array.from({ length: 5 }, () => `SN-${id.toUpperCase()}-${(serialSeq += 1)}`) : undefined;
    const restocked = await gql(
      `mutation($input: RestockVariantInput!) { restockVariant(input: $input) { id } }`,
      adminToken,
      { input: { variantId: id, quantity: 5, locationId: shopId, ...(units && { serials: units }) } },
    );
    expect(restocked.errors).toBeUndefined();
    return units ?? [];
  };

  const sell = async (variantId: string, quantity: number, serials?: string[]) => {
    const lines = [{ variantId, quantity }];
    const priced = await gql(
      `query($input: CounterSaleQuoteInput!) { counterSaleQuote(input: $input) { quoteHash } }`,
      cashier.token,
      { input: { pickupLocationId: PICKUP, lines } },
    );
    expect(priced.errors).toBeUndefined();
    const body = await gql(
      `mutation($input: RecordCounterSaleInput!) { recordCounterSale(input: $input) { id items { id } } }`,
      cashier.token,
      {
        input: {
          pickupLocationId: PICKUP,
          lines: [{ variantId, quantity, ...(serials && { serials }) }],
          quoteHash: priced.data!.counterSaleQuote.quoteHash,
          paymentMethod: 'CASH',
        },
      },
    );
    expect(body.errors).toBeUndefined();
    const sale = body.data!.recordCounterSale as { id: string; items: { id: string }[] };
    return { orderId: sale.id, orderItemId: sale.items[0].id };
  };

  const onHand = async (variantId: string) =>
    (await prisma.stockLevel.findUniqueOrThrow({ where: { variantId_locationId: { variantId, locationId: shopId } } }))
      .onHand;

  const returnSale = (input: Record<string, unknown>, token = cashier.token) =>
    gql(`mutation($input: ReturnCounterSaleInput!) { returnCounterSale(input: $input) { ${RETURN_FIELDS} } }`, token, {
      input,
    });

  const voidSale = (orderId: string, token = cashier.token) =>
    gql(`mutation($input: VoidCounterSaleInput!) { voidCounterSale(input: $input) { ${RETURN_FIELDS} } }`, token, {
      input: { orderId, reason: 'Wrong item rung up' },
    });

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    await resetDb(prisma);
    await seedMinimal(prisma);
    await prisma.store.updateMany({
      data: { addressStreet: null, addressArea: null, addressCity: null, addressRegion: null },
    });
    await prisma.pickupLocation.create({
      data: {
        id: PICKUP,
        name: 'Osu shop',
        address: '5 Oxford Street',
        city: 'Osu',
        region: 'GREATER_ACCRA',
        country: 'Ghana',
      },
    });
    adminToken = await signInAdmin(app);
    cashier = await staffMember('cashier-returns@test.local', 'CASHIER');
    const created = await gql(
      'mutation { createStockLocation(input: { name: "Osu returns floor", type: BRANCH }) { id } }',
      adminToken,
    );
    expect(created.errors).toBeUndefined();
    shopId = created.data!.createStockLocation.id as string;
    const listed = await gql(
      `mutation { setPickupLocationFulfilmentLocations(pickupLocationId: "${PICKUP}", input: { locationIds: ["${shopId}"] }) { id } }`,
      adminToken,
    );
    expect(listed.errors).toBeUndefined();
  });

  afterAll(() => app.close());

  it('lets the cashier take back part of a walk-in sale: stock back, cash paid out of their till, a credit note (UAT-092, UAT-100)', async () => {
    await product('cr_plain', false);
    const { orderId, orderItemId } = await sell('cr_plain', 3);
    const before = await onHand('cr_plain');

    const body = await returnSale({
      orderId,
      lines: [{ orderItemId, quantity: 2, reason: 'DEFECTIVE', restockQuantity: 1 }],
    });

    expect(body.errors).toBeUndefined();
    expect(body.data!.returnCounterSale).toMatchObject({
      status: 'REFUNDED',
      userId: null,
      lines: [{ orderItemId, quantity: 2, receivedQuantity: 2, restockQuantity: 1, writeOffQuantity: 1 }],
    });
    expect(await onHand('cr_plain')).toBe(before + 1);
    const refund = await prisma.refund.findFirstOrThrow({
      where: { returnRequestId: body.data!.returnCounterSale.id },
      include: { cashPayout: true },
    });
    expect(refund).toMatchObject({ status: 'PROCESSED', method: 'CASH', creditNoteNumber: expect.any(Number) });
    expect(refund.amount.toFixed(2)).toBe('230.00');
    expect(refund.cashPayout?.paidOutById).toBe(cashier.id);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entity: 'ReturnRequest', entityId: body.data!.returnCounterSale.id, action: 'CREATE' },
    });
    expect(audit).toMatchObject({
      action: 'CREATE',
      userId: cashier.id,
      details: expect.objectContaining({ counterSale: true }),
    });

    const notes = await gql(
      `{ viewOrder(id: "${orderId}") { receipt { invoiceNumber storeAddress } creditNotes {
        creditNoteNumber invoiceNumber total { amount } refundMethod lines { quantity amount { amount } } html } } }`,
      adminToken,
    );
    expect(notes.errors).toBeUndefined();
    const { receipt, creditNotes } = notes.data!.viewOrder;
    expect(receipt.storeAddress).toBe('5 Oxford Street, Osu, Greater Accra');
    expect(creditNotes).toEqual([
      {
        creditNoteNumber: refund.creditNoteNumber,
        invoiceNumber: receipt.invoiceNumber,
        total: { amount: '230.00' },
        refundMethod: 'CASH',
        lines: [{ quantity: 2, amount: { amount: '230.00' } }],
        html: expect.stringContaining(`Credit note no. ${refund.creditNoteNumber}`),
      },
    ]);

    const again = await returnSale({ orderId, lines: [{ orderItemId, quantity: 2, reason: 'DEFECTIVE' }] });
    expect(reasonOf(again)).toBe('RETURN_QUANTITY_EXCEEDED');
  });

  it('shows each serial and its warranty end on the receipt, and voids the sale with the units back on the shelf (UAT-094, UAT-092)', async () => {
    const serials = await product('cr_phone', true);
    const { orderId } = await sell('cr_phone', 2, serials.slice(0, 2));
    const before = await onHand('cr_phone');

    const read = await gql(
      `{ viewOrder(id: "${orderId}") { receipt { lines { serials { serial warrantyEndsAt } } html } } }`,
      adminToken,
    );
    expect(read.errors).toBeUndefined();
    const [line] = read.data!.viewOrder.receipt.lines;
    expect(line.serials.map((unit: { serial: string }) => unit.serial)).toEqual(serials.slice(0, 2).sort());
    expect(line.serials.every((unit: { warrantyEndsAt: string | null }) => unit.warrantyEndsAt !== null)).toBe(true);
    expect(read.data!.viewOrder.receipt.html).toContain(`Serial/IMEI ${serials[0]}, warranty until`);

    const voided = await voidSale(orderId);

    expect(voided.errors).toBeUndefined();
    expect(voided.data!.voidCounterSale).toMatchObject({
      status: 'REFUNDED',
      policyOverrideReason: 'Sale voided: Wrong item rung up',
      lines: [{ quantity: 2, restockQuantity: 2, writeOffQuantity: 0 }],
    });
    expect(await onHand('cr_phone')).toBe(before + 2);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entity: 'ReturnRequest', entityId: voided.data!.voidCounterSale.id, action: 'CREATE' },
    });
    expect(audit).toMatchObject({
      action: 'CREATE',
      userId: cashier.id,
      details: expect.objectContaining({ counterSale: true }),
    });
    const units = await prisma.serialUnit.findMany({ where: { serial: { in: serials.slice(0, 2) } } });
    expect(units.map((unit) => [unit.status, unit.locationId])).toEqual([
      ['IN_STOCK', shopId],
      ['IN_STOCK', shopId],
    ]);
    expect(reasonOf(await voidSale(orderId))).toBe('COUNTER_SALE_NOT_VOIDABLE');
  });

  it('voids only on the day of the sale and only counter sales', async () => {
    await product('cr_late', false);
    const { orderId } = await sell('cr_late', 1);
    const { createdAt } = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: { createdAt: true } });
    const twoDaysEarlier = new Date(createdAt.getTime() - 2 * 24 * 60 * 60 * 1000);
    await prisma.$executeRaw`UPDATE "Order" SET "createdAt" = ${twoDaysEarlier} WHERE "id" = ${orderId}`;

    expect(reasonOf(await voidSale(orderId))).toBe('COUNTER_SALE_VOID_EXPIRED');
    expect(await prisma.returnRequest.count({ where: { orderId } })).toBe(0);
  });

  it('lets a Manager accept a walk-in sale back outside the policy (UAT-092)', async () => {
    await product('cr_override', false);
    const { orderId, orderItemId } = await sell('cr_override', 1);

    const body = await gql(
      `mutation($input: AcceptReturnOutsidePolicyInput!) { acceptReturnOutsidePolicy(input: $input) { status userId } }`,
      adminToken,
      {
        input: {
          orderId,
          overrideReason: 'Goodwill',
          lines: [{ orderItemId, quantity: 1, reason: 'CHANGED_MIND' }],
        },
      },
    );

    expect(body.errors).toBeUndefined();
    expect(body.data!.acceptReturnOutsidePolicy).toEqual({ status: 'APPROVED', userId: null });
  });

  it('refuses staff without order.counter_sale', async () => {
    const support = await staffMember('support-returns@test.local', 'SUPPORT');

    const body = await voidSale('any-order', support.token);

    expect(body.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
  });
});
