import { Prisma, RefundMethod } from '../../generated/prisma/client';
import { formatMoney, markup } from '../../notifications/templates/render';
import { addressOf, ReceiptFacts } from './order-receipt';

type Decimal = Prisma.Decimal;

/** What a credit note is built from: the refund as recorded (never re-priced) and the invoice it corrects. */
export interface CreditNoteFacts {
  order: {
    id: string;
    orderNumber: number;
    invoiceNumber: number | null;
    currency: string;
    contactName: string | null;
  };
  store: ReceiptFacts['store'];
  shop: ReceiptFacts['shop'];
  refund: {
    id: string;
    creditNoteNumber: number;
    creditNoteIssuedAt: Date;
    amount: Decimal;
    taxAmount: Decimal | null;
    shippingAmount: Decimal;
    method: RefundMethod;
    lines: { productName: string; sku: string | null; quantity: number; amount: Decimal }[];
  };
}

export interface CreditNoteLine {
  productName: string;
  sku: string | null;
  quantity: number;
  amount: Decimal;
}

export interface CreditNote {
  creditNoteNumber: number;
  refundId: string;
  orderId: string;
  orderNumber: number;
  invoiceNumber: number | null;
  issuedAt: Date;
  currency: string;
  storeLegalName: string;
  storeTradingName: string;
  storeTin: string | null;
  storeVatRegistered: boolean;
  storeAddress: string | null;
  customerName: string | null;
  lines: CreditNoteLine[];
  shippingAmount: Decimal;
  /** Free amounts refunded beyond the lines and the delivery fee (refundOrder `amount`). */
  otherAmount: Decimal;
  total: Decimal;
  taxIncluded: Decimal | null;
  refundMethod: RefundMethod;
}

/**
 * The credit note of a processed refund (P11-O.1, UAT-100): numbered from the store's own sequence and naming the
 * invoice it corrects, with the units and amounts the refund recorded.
 */
export function buildCreditNote(facts: CreditNoteFacts): CreditNote {
  const { order, store, refund } = facts;
  const linesTotal = refund.lines.reduce((sum, line) => sum.add(line.amount), new Prisma.Decimal(0));
  return {
    creditNoteNumber: refund.creditNoteNumber,
    refundId: refund.id,
    orderId: order.id,
    orderNumber: order.orderNumber,
    invoiceNumber: order.invoiceNumber,
    issuedAt: refund.creditNoteIssuedAt,
    currency: order.currency,
    storeLegalName: store.legalName,
    storeTradingName: store.tradingName,
    storeTin: store.tin,
    storeVatRegistered: store.vatRegistered,
    storeAddress: addressOf(store, facts.shop),
    customerName: order.contactName,
    lines: refund.lines.map(({ productName, sku, quantity, amount }) => ({ productName, sku, quantity, amount })),
    shippingAmount: refund.shippingAmount,
    otherAmount: refund.amount.sub(linesTotal).sub(refund.shippingAmount),
    total: refund.amount,
    taxIncluded: refund.taxAmount,
    refundMethod: refund.method,
  };
}

const TIMESTAMP = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
});

const METHOD_LABELS: Record<RefundMethod, string> = {
  [RefundMethod.CASH]: 'Refunded in cash',
  [RefundMethod.PROVIDER]: 'Refunded to the original payment',
};

/** The credit note as a printable HTML document; every value is escaped by `markup`. */
export function renderCreditNoteHtml(note: CreditNote): string {
  const money = (amount: Decimal) => formatMoney(amount, note.currency);
  const row = (label: string, amount: Decimal) =>
    markup`<tr><td colspan="2">${label}</td><td class="amount">${money(amount)}</td></tr>`;
  const document = markup`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Credit note ${note.creditNoteNumber}</title>
<style>body{font-family:monospace;max-width:420px;margin:auto}table{width:100%;border-collapse:collapse}td{padding:2px 0;vertical-align:top}.amount{text-align:right}h1,p{margin:4px 0;text-align:center}</style>
</head><body>
<h1>${note.storeTradingName}</h1>
<p>${note.storeLegalName}</p>
${note.storeAddress && markup`<p>${note.storeAddress}</p>`}
${note.storeTin && markup`<p>TIN: ${note.storeTin}</p>`}
<p>Credit note no. ${note.creditNoteNumber}</p>
${note.invoiceNumber !== null && markup`<p>For ${note.storeVatRegistered ? 'tax invoice' : 'invoice'} no. ${note.invoiceNumber}, order #${note.orderNumber}</p>`}
<p>${TIMESTAMP.format(note.issuedAt)}</p>
${note.customerName && markup`<p>Customer: ${note.customerName}</p>`}
<table>
<tr><th align="left">Item</th><th>Qty</th><th class="amount">Amount</th></tr>
${note.lines.map(
  (line) =>
    markup`<tr><td>${line.productName}${line.sku && markup`<br>${line.sku}`}</td><td>${line.quantity}</td><td class="amount">${money(line.amount)}</td></tr>`,
)}
${note.shippingAmount.gt(0) && row('Delivery', note.shippingAmount)}
${note.otherAmount.gt(0) && row('Other amount', note.otherAmount)}
${row('Total credited', note.total)}
${note.taxIncluded?.gt(0) && row('incl. VAT and levies', note.taxIncluded)}
</table>
<p>${METHOD_LABELS[note.refundMethod]}</p>
</body></html>`;
  return document.value;
}
