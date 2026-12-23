import {
  OrderAdjustmentTarget,
  OrderAdjustmentType,
  PaymentChannel,
  PaymentProvider,
  Prisma,
} from '../../generated/prisma/client';

type Decimal = Prisma.Decimal;

/** How a receipt says the order was paid. */
export enum ReceiptPaymentMethod {
  CASH = 'CASH',
  MOBILE_MONEY = 'MOBILE_MONEY',
  CARD = 'CARD',
  CASH_ON_DELIVERY = 'CASH_ON_DELIVERY',
  /** An online payment whose channel could not be mapped (older attempts, P11-P.6). */
  ONLINE = 'ONLINE',
}

export const RECEIPT_PAYMENT_LABELS: Record<ReceiptPaymentMethod, string> = {
  [ReceiptPaymentMethod.CASH]: 'Cash',
  [ReceiptPaymentMethod.MOBILE_MONEY]: 'Mobile money',
  [ReceiptPaymentMethod.CARD]: 'Card',
  [ReceiptPaymentMethod.CASH_ON_DELIVERY]: 'Cash on delivery',
  [ReceiptPaymentMethod.ONLINE]: 'Online payment',
};

/** What a receipt is built from: the order's stored snapshot (never re-priced), the store and the accepted payment. */
export interface ReceiptFacts {
  order: {
    id: string;
    orderNumber: number;
    /** Taken when the payment was accepted (P10-O.5); null only if it never was. */
    invoiceNumber: number | null;
    createdAt: Date;
    currency: string;
    contactName: string | null;
    subtotal: Decimal | null;
    discountTotal: Decimal | null;
    shippingTotal: Decimal | null;
    taxTotal: Decimal | null;
    grandTotal: Decimal;
  };
  items: {
    productName: string;
    sku: string | null;
    quantity: number;
    unitListPrice: Decimal;
    unitDiscount: Decimal;
    lineTotal: Decimal;
    taxLines: { name: string; rate: Decimal; amount: Decimal }[];
    /** The serial-tracked units sold on the line (P11-O.1), with when their warranty ends once it started. */
    serials: ReceiptSerial[];
  }[];
  /** The order's adjustments as stored: one per promotion and line, cart promotion, shipping promotion, points. */
  adjustments: {
    type: OrderAdjustmentType;
    target: OrderAdjustmentTarget;
    sourceId: string | null;
    code: string | null;
    promotionName: string | null;
    amount: Decimal;
  }[];
  store: {
    legalName: string;
    tradingName: string;
    tin: string | null;
    vatRegistered: boolean;
    addressStreet: string | null;
    addressArea: string | null;
    addressCity: string | null;
    addressRegion: string | null;
    supportPhone: string | null;
    supportEmail: string | null;
  };
  payment: {
    provider: PaymentProvider;
    channel: PaymentChannel | null;
    reference: string | null;
    paidAt: Date;
    /** Cash at the counter: what the customer handed over. */
    amountTendered: Decimal | null;
  };
  /** Who sold it at the counter; null for other orders or when the viewer may not see it. */
  cashierName: string | null;
  /** The shop a counter sale was made at (its pickup point as snapshotted); null for other orders. */
  shop: { address: string | null; city: string | null; region: string | null } | null;
}

export interface ReceiptSerial {
  serial: string;
  warrantyEndsAt: Date | null;
}

export interface ReceiptLine {
  productName: string;
  sku: string | null;
  quantity: number;
  unitPrice: Decimal;
  unitDiscount: Decimal;
  lineTotal: Decimal;
  /** VAT and levies included in the line total. */
  tax: Decimal;
  serials: ReceiptSerial[];
}

/** A promotion (summed over the lines it reduced), a coupon or redeemed points, as the receipt names it. */
export interface ReceiptDiscount {
  label: string;
  code: string | null;
  /** Off the delivery fee (free shipping) rather than the goods. */
  onDelivery: boolean;
  /** Negative. */
  amount: Decimal;
}

export interface ReceiptTax {
  name: string;
  rate: Decimal;
  amount: Decimal;
}

export interface OrderReceipt {
  orderId: string;
  orderNumber: number;
  invoiceNumber: number | null;
  currency: string;
  placedAt: Date;
  issuedAt: Date;
  storeLegalName: string;
  storeTradingName: string;
  storeTin: string | null;
  storeVatRegistered: boolean;
  storeAddress: string | null;
  storePhone: string | null;
  storeEmail: string | null;
  customerName: string | null;
  cashierName: string | null;
  lines: ReceiptLine[];
  discounts: ReceiptDiscount[];
  taxes: ReceiptTax[];
  subtotal: Decimal | null;
  discountTotal: Decimal | null;
  shippingTotal: Decimal | null;
  taxTotal: Decimal | null;
  grandTotal: Decimal;
  paymentMethod: ReceiptPaymentMethod;
  paymentReference: string | null;
  amountTendered: Decimal | null;
  change: Decimal | null;
}

const ZERO = new Prisma.Decimal(0);

function paymentMethodOf(payment: ReceiptFacts['payment']): ReceiptPaymentMethod {
  if (payment.provider === PaymentProvider.CASH_ON_DELIVERY) return ReceiptPaymentMethod.CASH_ON_DELIVERY;
  if (payment.channel === PaymentChannel.CASH) return ReceiptPaymentMethod.CASH;
  if (payment.channel === PaymentChannel.MOBILE_MONEY) return ReceiptPaymentMethod.MOBILE_MONEY;
  if (payment.channel === PaymentChannel.CARD) return ReceiptPaymentMethod.CARD;
  return ReceiptPaymentMethod.ONLINE;
}

/** The reference the payer recognises: their mobile money transaction, or the online payment reference. */
function paymentReferenceOf(payment: ReceiptFacts['payment']): string | null {
  if (payment.reference === null) return null;
  return payment.provider === PaymentProvider.IN_STORE ? payment.reference.replace(/^momo:/, '') : payment.reference;
}

/** "GREATER_ACCRA" -> "Greater Accra". */
function regionName(region: string): string {
  return region
    .split('_')
    .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
    .join(' ');
}

function joinAddress(parts: (string | null)[]): string | null {
  const present = parts.filter((part): part is string => !!part);
  return present.length === 0 ? null : present.join(', ');
}

/** The store's address; when it has none, the address of the shop a counter sale was made at (UAT-100). */
export function addressOf(store: ReceiptFacts['store'], shop: ReceiptFacts['shop']): string | null {
  const own = joinAddress([
    store.addressStreet,
    store.addressArea,
    store.addressCity,
    store.addressRegion && regionName(store.addressRegion),
  ]);
  if (own !== null || shop === null) return own;
  return joinAddress([shop.address, shop.city, shop.region && regionName(shop.region)]);
}

/** Each tax summed over the lines, by name and rate, in the order first met. */
function taxesOf(items: ReceiptFacts['items']): ReceiptTax[] {
  const byKey = new Map<string, ReceiptTax>();
  for (const line of items.flatMap((item) => item.taxLines)) {
    const key = `${line.name}|${line.rate.toString()}`;
    const known = byKey.get(key);
    byKey.set(key, known ? { ...known, amount: known.amount.add(line.amount) } : { ...line });
  }
  return [...byKey.values()];
}

const LOYALTY_LABEL = 'Loyalty points';

/** Each promotion summed over the lines it reduced, then the cart, shipping and points ones, in the order stored. */
function discountsOf(adjustments: ReceiptFacts['adjustments']): ReceiptDiscount[] {
  const byKey = new Map<string, ReceiptDiscount>();
  for (const adjustment of adjustments) {
    const onDelivery = adjustment.target === OrderAdjustmentTarget.SHIPPING;
    const key = `${adjustment.type}|${adjustment.sourceId ?? ''}|${onDelivery}`;
    const known = byKey.get(key);
    const label =
      adjustment.promotionName ??
      (adjustment.type === OrderAdjustmentType.LOYALTY_POINTS ? LOYALTY_LABEL : (adjustment.code ?? 'Discount'));
    byKey.set(
      key,
      known
        ? { ...known, amount: known.amount.add(adjustment.amount) }
        : { label, code: adjustment.code, onDelivery, amount: adjustment.amount },
    );
  }
  return [...byKey.values()];
}

/**
 * The receipt of a paid order (P10-W.1, UAT-038) from what the order stored when it was placed: lines with their unit
 * price, discount, total and the tax they include, the tax summary, the totals and how it was paid (for cash at the
 * counter, what was handed over and the change). Nothing is re-priced.
 */
export function buildReceipt(facts: ReceiptFacts): OrderReceipt {
  const { order, store, payment } = facts;
  const amountTendered = payment.amountTendered;
  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    invoiceNumber: order.invoiceNumber,
    currency: order.currency,
    placedAt: order.createdAt,
    issuedAt: payment.paidAt,
    storeLegalName: store.legalName,
    storeTradingName: store.tradingName,
    storeTin: store.tin,
    storeVatRegistered: store.vatRegistered,
    storeAddress: addressOf(store, facts.shop),
    storePhone: store.supportPhone,
    storeEmail: store.supportEmail,
    customerName: order.contactName,
    cashierName: facts.cashierName,
    lines: facts.items.map((item) => ({
      productName: item.productName,
      sku: item.sku,
      quantity: item.quantity,
      unitPrice: item.unitListPrice,
      unitDiscount: item.unitDiscount,
      lineTotal: item.lineTotal,
      tax: item.taxLines.reduce((sum, line) => sum.add(line.amount), ZERO),
      serials: item.serials,
    })),
    discounts: discountsOf(facts.adjustments),
    taxes: taxesOf(facts.items),
    subtotal: order.subtotal,
    discountTotal: order.discountTotal,
    shippingTotal: order.shippingTotal,
    taxTotal: order.taxTotal,
    grandTotal: order.grandTotal,
    paymentMethod: paymentMethodOf(payment),
    paymentReference: paymentReferenceOf(payment),
    amountTendered,
    change: amountTendered && amountTendered.sub(order.grandTotal),
  };
}
