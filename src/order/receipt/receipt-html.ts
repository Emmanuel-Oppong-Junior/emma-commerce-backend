import { Prisma } from '../../generated/prisma/client';
import { formatMoney, markup } from '../../notifications/templates/render';
import { OrderReceipt, RECEIPT_PAYMENT_LABELS } from './order-receipt';

const TIMESTAMP = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
});

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function percent(rate: Prisma.Decimal): string {
  return `${rate.mul(100).toDecimalPlaces(2).toString()}%`;
}

/**
 * The receipt as a printable HTML document. Every value is escaped by `markup`, so product, store and customer names
 * cannot inject markup. Times are on the store's calendar (Africa/Accra = UTC).
 */
export function renderReceiptHtml(receipt: OrderReceipt): string {
  const money = (amount: Prisma.Decimal) => formatMoney(amount, receipt.currency);
  const total = (label: string, amount: Prisma.Decimal | null) =>
    amount && markup`<tr><td colspan="3">${label}</td><td class="amount">${money(amount)}</td></tr>`;
  const document = markup`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Receipt ${receipt.orderNumber}</title>
<style>body{font-family:monospace;max-width:420px;margin:auto}table{width:100%;border-collapse:collapse}td{padding:2px 0;vertical-align:top}.amount{text-align:right}h1,p{margin:4px 0;text-align:center}</style>
</head><body>
<h1>${receipt.storeTradingName}</h1>
<p>${receipt.storeLegalName}</p>
${receipt.storeAddress && markup`<p>${receipt.storeAddress}</p>`}
${receipt.storePhone && markup`<p>Tel: ${receipt.storePhone}</p>`}
${receipt.storeTin && markup`<p>TIN: ${receipt.storeTin}</p>`}
${receipt.invoiceNumber !== null && markup`<p>${receipt.storeVatRegistered ? 'Tax invoice' : 'Invoice'} no. ${receipt.invoiceNumber}</p>`}
<p>Receipt for order #${receipt.orderNumber}</p>
<p>${TIMESTAMP.format(receipt.issuedAt)}</p>
${receipt.customerName && markup`<p>Customer: ${receipt.customerName}</p>`}
${receipt.cashierName && markup`<p>Served by: ${receipt.cashierName}</p>`}
<table>
<tr><th align="left">Item</th><th>Qty</th><th class="amount">Price</th><th class="amount">Total</th></tr>
${receipt.lines.map(
  (line) =>
    markup`<tr><td>${line.productName}${line.sku && markup`<br>${line.sku}`}${
      line.unitDiscount.gt(0) && markup`<br>Discount ${money(line.unitDiscount)} each`
    }${line.serials.map(
      (unit) =>
        markup`<br>Serial/IMEI ${unit.serial}${unit.warrantyEndsAt && markup`, warranty until ${DAY.format(unit.warrantyEndsAt)}`}`,
    )}</td><td>${line.quantity}</td><td class="amount">${money(line.unitPrice)}</td><td class="amount">${money(line.lineTotal)}</td></tr>`,
)}
${total('Subtotal', receipt.subtotal)}
${receipt.discounts.filter((discount) => !discount.onDelivery).map((discount) => total(discount.label, discount.amount))}
${receipt.shippingTotal?.gt(0) && total('Delivery', receipt.shippingTotal)}
${receipt.discounts
  .filter((discount) => discount.onDelivery)
  .map((discount) => total(`Delivery incl. ${discount.label}`, discount.amount))}
${total('Total', receipt.grandTotal)}
${receipt.taxes.map(
  (tax) =>
    markup`<tr><td colspan="3">incl. ${tax.name} ${percent(tax.rate)}</td><td class="amount">${money(tax.amount)}</td></tr>`,
)}
<tr><td colspan="3">Paid by ${RECEIPT_PAYMENT_LABELS[receipt.paymentMethod]}${
    receipt.paymentReference && markup` (ref ${receipt.paymentReference})`
  }</td><td class="amount">${money(receipt.grandTotal)}</td></tr>
${total('Cash tendered', receipt.amountTendered)}
${total('Change', receipt.change)}
</table>
<p>Thank you for shopping with us.</p>
</body></html>`;
  return document.value;
}
