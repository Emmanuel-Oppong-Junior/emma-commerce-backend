import { OrderAdjustmentTarget, OrderAdjustmentType, PaymentProvider, Prisma } from '../../generated/prisma/client';
import { buildReceipt, ReceiptFacts, ReceiptPaymentMethod } from './order-receipt';
import { renderReceiptHtml } from './receipt-html';

const d = (value: string) => new Prisma.Decimal(value);

function adjustmentOf(
  type: OrderAdjustmentType,
  sourceId: string | null,
  promotionName: string | null,
  amount: string,
  target: OrderAdjustmentTarget = OrderAdjustmentTarget.MERCHANDISE,
): ReceiptFacts['adjustments'][number] {
  return { type, target, sourceId, code: null, promotionName, amount: d(amount) };
}

function facts(overrides: Partial<ReceiptFacts> = {}): ReceiptFacts {
  return {
    order: {
      id: 'o1',
      orderNumber: 10042,
      invoiceNumber: 77,
      createdAt: new Date('2026-12-16T10:00:00Z'),
      currency: 'GHS',
      contactName: 'Ama <b>Mensah</b>',
      subtotal: d('230.00'),
      discountTotal: d('10.00'),
      shippingTotal: d('0.00'),
      taxTotal: d('28.70'),
      grandTotal: d('220.00'),
    },
    items: [
      {
        productName: 'Rice & Beans',
        sku: 'RB-1',
        quantity: 2,
        unitListPrice: d('100.00'),
        unitDiscount: d('5.00'),
        lineTotal: d('190.00'),
        taxLines: [
          { name: 'VAT', rate: d('0.15'), amount: d('21.70') },
          { name: 'NHIL', rate: d('0.025'), amount: d('3.60') },
        ],
        serials: [],
      },
      {
        productName: 'Water',
        sku: null,
        quantity: 1,
        unitListPrice: d('30.00'),
        unitDiscount: d('0.00'),
        lineTotal: d('30.00'),
        taxLines: [{ name: 'VAT', rate: d('0.15'), amount: d('3.40') }],
        serials: [],
      },
    ],
    adjustments: [
      adjustmentOf(OrderAdjustmentType.DISCOUNT, 'promo1', 'Rice week', '-5.00'),
      adjustmentOf(OrderAdjustmentType.DISCOUNT, 'promo1', 'Rice week', '-5.00'),
    ],
    store: {
      legalName: 'Emma Ventures Ltd',
      tradingName: 'Emma Shop',
      tin: 'C0012345678',
      vatRegistered: true,
      addressStreet: '12 Ring Road',
      addressArea: 'Osu',
      addressCity: 'Accra',
      addressRegion: 'GREATER_ACCRA',
      supportPhone: '+233302000000',
      supportEmail: null,
    },
    payment: {
      provider: PaymentProvider.IN_STORE,
      channel: 'CASH',
      reference: null,
      paidAt: new Date('2026-12-16T10:30:00Z'),
      amountTendered: d('250.00'),
    },
    cashierName: 'Kofi Cashier',
    shop: null,
    ...overrides,
  };
}

describe('buildReceipt', () => {
  it('lists the stored lines with their tax, the tax summary and the cash change', () => {
    const receipt = buildReceipt(facts());

    expect(receipt).toMatchObject({
      orderNumber: 10042,
      issuedAt: new Date('2026-12-16T10:30:00Z'),
      storeAddress: '12 Ring Road, Osu, Accra, Greater Accra',
      storeTin: 'C0012345678',
      paymentMethod: ReceiptPaymentMethod.CASH,
      paymentReference: null,
      cashierName: 'Kofi Cashier',
    });
    expect(receipt.lines.map((line) => [line.productName, line.unitPrice.toFixed(2), line.tax.toFixed(2)])).toEqual([
      ['Rice & Beans', '100.00', '25.30'],
      ['Water', '30.00', '3.40'],
    ]);
    expect(receipt.taxes.map((tax) => [tax.name, tax.rate.toString(), tax.amount.toFixed(2)])).toEqual([
      ['VAT', '0.15', '25.10'],
      ['NHIL', '0.025', '3.60'],
    ]);
    expect(receipt.change?.toFixed(2)).toBe('30.00');
  });

  it('shows the mobile money reference without its storage prefix, and no change', () => {
    const receipt = buildReceipt(
      facts({
        payment: { ...facts().payment, channel: 'MOBILE_MONEY', reference: 'momo:5550001', amountTendered: null },
      }),
    );

    expect(receipt).toMatchObject({
      paymentMethod: ReceiptPaymentMethod.MOBILE_MONEY,
      paymentReference: '5550001',
      amountTendered: null,
      change: null,
    });
  });

  it('names online and cash-on-delivery payments', () => {
    const paystack = { provider: PaymentProvider.PAYSTACK, reference: 'ps_ref_1', amountTendered: null };
    const of = (payment: Partial<ReceiptFacts['payment']>) =>
      buildReceipt(facts({ payment: { ...facts().payment, ...payment } }));

    expect(of({ ...paystack, channel: 'CARD' })).toMatchObject({ paymentMethod: 'CARD', paymentReference: 'ps_ref_1' });
    expect(of({ ...paystack, channel: 'card' }).paymentMethod).toBe(ReceiptPaymentMethod.ONLINE);
    expect(of({ provider: PaymentProvider.CASH_ON_DELIVERY, channel: 'CASH_ON_DELIVERY' }).paymentMethod).toBe(
      ReceiptPaymentMethod.CASH_ON_DELIVERY,
    );
  });

  it('names each discount once, summed over its lines, and labels points and delivery discounts', () => {
    const receipt = buildReceipt(
      facts({
        adjustments: [
          ...facts().adjustments,
          { ...adjustmentOf(OrderAdjustmentType.COUPON, 'promo2', null, '-3.00'), code: 'SAVE3' },
          adjustmentOf(OrderAdjustmentType.LOYALTY_POINTS, null, null, '-2.00'),
          adjustmentOf(OrderAdjustmentType.DISCOUNT, 'ship', 'Free delivery', '-15.00', OrderAdjustmentTarget.SHIPPING),
        ],
      }),
    );

    expect(
      receipt.discounts.map((discount) => [discount.label, discount.onDelivery, discount.amount.toFixed(2)]),
    ).toEqual([
      ['Rice week', false, '-10.00'],
      ['SAVE3', false, '-3.00'],
      ['Loyalty points', false, '-2.00'],
      ['Free delivery', true, '-15.00'],
    ]);
    expect(receipt).toMatchObject({ invoiceNumber: 77, placedAt: new Date('2026-12-16T10:00:00Z') });
  });

  it('has no address when the store has none', () => {
    const store = { ...facts().store, addressStreet: null, addressArea: null, addressCity: null, addressRegion: null };

    expect(buildReceipt(facts({ store })).storeAddress).toBeNull();
  });

  it("falls back to the counter sale's shop address when the store has none (UAT-100)", () => {
    const store = { ...facts().store, addressStreet: null, addressArea: null, addressCity: null, addressRegion: null };
    const shop = { address: '5 Oxford Street', city: 'Osu', region: 'GREATER_ACCRA' };

    expect(buildReceipt(facts({ store, shop })).storeAddress).toBe('5 Oxford Street, Osu, Greater Accra');
    expect(buildReceipt(facts({ shop })).storeAddress).toBe('12 Ring Road, Osu, Accra, Greater Accra');
  });
});

describe('renderReceiptHtml', () => {
  it('renders the store, lines, totals and payment, escaping every value', () => {
    const html = renderReceiptHtml(buildReceipt(facts()));

    expect(html).toContain('Emma Shop');
    expect(html).toContain('TIN: C0012345678');
    expect(html).toContain('Receipt for order #10042');
    expect(html).toContain('Tax invoice no. 77');
    expect(html).toContain('Rice week</td><td class="amount">GHS -10.00');
    expect(html).toContain('Rice &amp; Beans');
    expect(html).toContain('Customer: Ama &lt;b&gt;Mensah&lt;/b&gt;');
    expect(html).not.toContain('<b>Mensah');
    expect(html).toContain('Served by: Kofi Cashier');
    expect(html).toContain('incl. VAT 15%');
    expect(html).toContain('incl. NHIL 2.5%');
    expect(html).toContain('GHS 220.00');
    expect(html).toContain('Paid by Cash');
    expect(html).toContain('Change</td><td class="amount">GHS 30.00');
  });

  it('lists each serial or IMEI sold with its warranty end (UAT-094)', () => {
    const [phone, water] = facts().items;
    const items = [
      {
        ...phone,
        serials: [
          { serial: '356938035643809', warrantyEndsAt: new Date('2027-12-16T10:30:00Z') },
          { serial: 'SN<2>', warrantyEndsAt: null },
        ],
      },
      water,
    ];
    const receipt = buildReceipt(facts({ items }));
    const html = renderReceiptHtml(receipt);

    expect(receipt.lines[0].serials).toEqual(items[0].serials);
    expect(html).toContain('Serial/IMEI 356938035643809, warranty until 16 Dec 2027');
    expect(html).toContain('Serial/IMEI SN&lt;2&gt;<');
  });

  it('leaves out the cashier when it is not shown to the viewer', () => {
    const html = renderReceiptHtml(buildReceipt(facts({ cashierName: null })));

    expect(html).not.toContain('Served by');
  });
});
