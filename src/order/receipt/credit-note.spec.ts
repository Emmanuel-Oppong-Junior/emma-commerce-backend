import { Prisma, RefundMethod } from '../../generated/prisma/client';
import { buildCreditNote, CreditNoteFacts, renderCreditNoteHtml } from './credit-note';

const d = (value: string) => new Prisma.Decimal(value);

function facts(overrides: Partial<CreditNoteFacts['refund']> = {}): CreditNoteFacts {
  return {
    order: { id: 'o1', orderNumber: 10120, invoiceNumber: 41, currency: 'GHS', contactName: 'Walk <i>in</i>' },
    store: {
      legalName: 'Emma Ventures Ltd',
      tradingName: 'Emma Shop',
      tin: 'C0012345678',
      vatRegistered: true,
      addressStreet: null,
      addressArea: null,
      addressCity: null,
      addressRegion: null,
      supportPhone: null,
      supportEmail: null,
    },
    shop: { address: '5 Oxford Street', city: 'Osu', region: 'GREATER_ACCRA' },
    refund: {
      id: 'r1',
      creditNoteNumber: 3,
      creditNoteIssuedAt: new Date('2026-12-20T09:00:00Z'),
      amount: d('130.00'),
      taxAmount: d('16.95'),
      shippingAmount: d('0.00'),
      method: RefundMethod.CASH,
      lines: [{ productName: 'itel A70', sku: 'ITEL-A70', quantity: 1, amount: d('130.00') }],
      ...overrides,
    },
  };
}

describe('buildCreditNote', () => {
  it('numbers the note, names the invoice and credits the refunded units (UAT-100)', () => {
    const note = buildCreditNote(facts());

    expect(note).toMatchObject({
      creditNoteNumber: 3,
      invoiceNumber: 41,
      orderNumber: 10120,
      storeAddress: '5 Oxford Street, Osu, Greater Accra',
      refundMethod: RefundMethod.CASH,
    });
    expect(note.total.toFixed(2)).toBe('130.00');
    expect(note.otherAmount.toFixed(2)).toBe('0.00');
  });

  it('shows the delivery fee and a free amount apart from the lines', () => {
    const note = buildCreditNote(facts({ amount: d('150.00'), shippingAmount: d('15.00') }));

    expect(note.otherAmount.toFixed(2)).toBe('5.00');
  });
});

describe('renderCreditNoteHtml', () => {
  it('renders the note, escaping every value', () => {
    const html = renderCreditNoteHtml(buildCreditNote(facts()));

    expect(html).toContain('Credit note no. 3');
    expect(html).toContain('For tax invoice no. 41, order #10120');
    expect(html).toContain('Customer: Walk &lt;i&gt;in&lt;/i&gt;');
    expect(html).toContain('Total credited</td><td class="amount">GHS 130.00');
    expect(html).toContain('Refunded in cash');
    expect(html).not.toContain('Other amount');
  });
});
