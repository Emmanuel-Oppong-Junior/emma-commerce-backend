import { Field, ID, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { Decimal } from '@prisma/client/runtime/client';
import { MoneyObject } from '../../commons/money/money.object';
import { GraphQLDecimal } from '../../commons/money/decimal.scalar';
import { staffWith } from '../../iam/authorization/staff-permission.field-middleware';
import { ReceiptPaymentMethod } from './order-receipt';

registerEnumType(ReceiptPaymentMethod, { name: 'ReceiptPaymentMethod' });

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
    'The receipt of a paid order (P10-W.1): from the order snapshot as placed, never re-priced. A VAT invoice with ' +
    'its own numbering comes later (P10-O.5)',
})
export class OrderReceipt {
  @Field(() => ID)
  orderId: string;

  @Field(() => Int)
  orderNumber: number;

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

  @Field(() => String, { nullable: true, description: 'Street, area, town and region; null when the store has none' })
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
