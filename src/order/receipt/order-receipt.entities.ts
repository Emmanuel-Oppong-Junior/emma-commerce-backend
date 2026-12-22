import { Field, ID, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { Decimal } from '@prisma/client/runtime/client';
import { MoneyObject } from '../../commons/money/money.object';
import { GraphQLDecimal } from '../../commons/money/decimal.scalar';
import { staffWith } from '../../iam/authorization/staff-permission.field-middleware';
import { RefundMethod } from '../../returns/enums/refund-reason.enum';
import { ReceiptPaymentMethod } from './order-receipt';

registerEnumType(ReceiptPaymentMethod, { name: 'ReceiptPaymentMethod' });

@ObjectType({ description: 'A serial-tracked unit sold on a receipt line (P11-O.1)' })
export class OrderReceiptSerial {
  @Field({ description: 'The serial number or IMEI' })
  serial: string;

  @Field(() => Date, { nullable: true, description: 'When its warranty ends; null without a warranty' })
  warrantyEndsAt: Date | null;
}

@ObjectType()
export class OrderReceiptLine {
  @Field()
  productName: string;

  @Field(() => String, { nullable: true })
  sku: string | null;

  @Field(() => Int)
  quantity: number;

  @Field(() => MoneyObject, { description: 'One unit as listed, tax included' })
  unitPrice: Decimal;

  @Field(() => MoneyObject, { description: 'Item discount taken off one unit' })
  unitDiscount: Decimal;

  @Field(() => MoneyObject, { description: '(unitPrice - unitDiscount) x quantity, tax included' })
  lineTotal: Decimal;

  @Field(() => MoneyObject, { description: 'VAT and levies included in lineTotal' })
  tax: Decimal;

  @Field(() => [OrderReceiptSerial], { description: 'The units sold, for serial-tracked products (P11-O.1)' })
  serials: OrderReceiptSerial[];
}

@ObjectType({ description: 'A discount on the receipt: a promotion summed over the lines it reduced, or the points' })
export class OrderReceiptDiscount {
  @Field({ description: 'The promotion\'s name when ordered; "Loyalty points" for redeemed points' })
  label: string;

  @Field(() => String, { nullable: true, description: 'The coupon code that unlocked it' })
  code: string | null;

  @Field({ description: 'Taken off the delivery fee (already in shippingTotal), not the goods' })
  onDelivery: boolean;

  @Field(() => MoneyObject, { description: 'Negative' })
  amount: Decimal;
}

@ObjectType({ description: 'A tax included in the order, summed over its lines' })
export class OrderReceiptTax {
  @Field()
  name: string;

  @Field(() => GraphQLDecimal, { description: 'Rate as a decimal (e.g. 0.15 for 15%)' })
  rate: Decimal;

  @Field(() => MoneyObject)
  amount: Decimal;
}

@ObjectType({
  description:
    'The receipt and invoice of a paid order (P10-W.1, P10-O.5): from the order snapshot as placed, never re-priced, ' +
    'numbered with the invoice number its payment took',
})
export class OrderReceipt {
  @Field(() => ID)
  orderId: string;

  @Field(() => Int)
  orderNumber: number;

  @Field(() => Int, {
    nullable: true,
    description:
      "The invoice number (P10-O.5): the store's next one, taken without gaps when the payment was accepted; a tax " +
      'invoice when storeVatRegistered',
  })
  invoiceNumber: number | null;

  @Field({ description: 'When the order was placed' })
  placedAt: Date;

  @Field({ description: 'When it was paid: the cash collection time, else the payment time' })
  issuedAt: Date;

  @Field()
  storeLegalName: string;

  @Field()
  storeTradingName: string;

  @Field(() => String, { nullable: true })
  storeTin: string | null;

  @Field()
  storeVatRegistered: boolean;

  @Field(() => String, {
    nullable: true,
    description:
      "Street, area, town and region; when the store has none, a counter sale's shop (its pickup point) address " +
      '(P11-O.1); null otherwise',
  })
  storeAddress: string | null;

  @Field(() => String, { nullable: true })
  storePhone: string | null;

  @Field(() => String, { nullable: true })
  storeEmail: string | null;

  @Field(() => String, { nullable: true, description: "The order's contact name (account name or walk-in name)" })
  customerName: string | null;

  @Field(() => String, {
    nullable: true,
    description: 'Counter sales: the cashier who sold it (staff with order.view; also only in their html)',
    middleware: [staffWith('order.view')],
  })
  cashierName: string | null;

  @Field(() => [OrderReceiptLine])
  lines: OrderReceiptLine[];

  @Field(() => [OrderReceiptDiscount], { description: 'Each promotion, coupon and the points, named (P10-O.5)' })
  discounts: OrderReceiptDiscount[];

  @Field(() => [OrderReceiptTax])
  taxes: OrderReceiptTax[];

  @Field(() => MoneyObject, { nullable: true, description: 'Null on some orders placed before P1-O.1' })
  subtotal: Decimal | null;

  @Field(() => MoneyObject, { nullable: true })
  discountTotal: Decimal | null;

  @Field(() => MoneyObject, { nullable: true })
  shippingTotal: Decimal | null;

  @Field(() => MoneyObject, { nullable: true })
  taxTotal: Decimal | null;

  @Field(() => MoneyObject)
  grandTotal: Decimal;

  @Field(() => ReceiptPaymentMethod)
  paymentMethod: ReceiptPaymentMethod;

  @Field(() => String, {
    nullable: true,
    description: "The payer's mobile money reference at the counter, or the online payment reference",
  })
  paymentReference: string | null;

  @Field(() => MoneyObject, { nullable: true, description: 'Cash at the counter: what the customer handed over' })
  amountTendered: Decimal | null;

  @Field(() => MoneyObject, { nullable: true, description: 'Cash at the counter: amountTendered - grandTotal' })
  change: Decimal | null;

  @Field({ description: 'The receipt as a printable HTML document (every value escaped)' })
  html: string;
}

@ObjectType({ description: 'Units a credit note credits back' })
export class CreditNoteLine {
  @Field()
  productName: string;

  @Field(() => String, { nullable: true })
  sku: string | null;

  @Field(() => Int)
  quantity: number;

  @Field(() => MoneyObject, { description: 'What these units were charged, credited back' })
  amount: Decimal;
}

@ObjectType({
  description:
    "The credit note of a processed refund (P11-O.1): numbered from the store's own sequence, without gaps, naming " +
    'the invoice it corrects; from the refund as recorded',
})
export class CreditNote {
  @Field(() => Int)
  creditNoteNumber: number;

  @Field(() => ID)
  refundId: string;

  @Field(() => ID)
  orderId: string;

  @Field(() => Int)
  orderNumber: number;

  @Field(() => Int, { nullable: true, description: 'The invoice it corrects' })
  invoiceNumber: number | null;

  @Field({ description: 'When the refund was processed' })
  issuedAt: Date;

  @Field()
  storeLegalName: string;

  @Field()
  storeTradingName: string;

  @Field(() => String, { nullable: true })
  storeTin: string | null;

  @Field()
  storeVatRegistered: boolean;

  @Field(() => String, { nullable: true, description: 'As on the receipt (with the counter sale shop fallback)' })
  storeAddress: string | null;

  @Field(() => String, { nullable: true })
  customerName: string | null;

  @Field(() => [CreditNoteLine])
  lines: CreditNoteLine[];

  @Field(() => MoneyObject, { description: 'The delivery fee credited back' })
  shippingAmount: Decimal;

  @Field(() => MoneyObject, { description: 'Any amount credited beyond the lines and the delivery fee' })
  otherAmount: Decimal;

  @Field(() => MoneyObject)
  total: Decimal;

  @Field(() => MoneyObject, { nullable: true, description: 'VAT and levies included in total; null when unknown' })
  taxIncluded: Decimal | null;

  @Field(() => RefundMethod)
  refundMethod: RefundMethod;

  @Field({ description: 'The credit note as a printable HTML document (every value escaped)' })
  html: string;
}
