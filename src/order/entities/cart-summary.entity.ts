import { Field, ID, Int, ObjectType } from '@nestjs/graphql';
import { Decimal } from '@prisma/client/runtime/client';
import { Currency } from '../../generated/prisma/client';
import { MoneyObject } from '../../commons/money/money.object';
import { CurrencyEnum } from '../../products/enums/product.enum';
import { QuoteLine, QuoteOrderAdjustment } from './checkout-quote.entity';

@ObjectType({ description: 'A cart line the summary could not price' })
export class UnpricedCartItem {
  @Field(() => ID)
  cartItemId: string;

  @Field({ description: 'Why: the variant is gone, not on sale, has no price or is priced in another currency' })
  reason: string;
}

@ObjectType({
  description:
    'The cart priced by the pricing engine before a delivery is chosen (P10-O.4): price lists, item and cart ' +
    'promotions and the tax included, without a coupon, loyalty points or delivery fee. Stock is checked at checkout',
})
export class CartSummary {
  @Field(() => CurrencyEnum)
  currency: Currency;

  @Field(() => Int, { description: 'The pricing rules that produced it' })
  pricingVersion: number;

  @Field(() => [QuoteLine], { description: 'In cart order, each line after its item promotions' })
  lines: QuoteLine[];

  @Field(() => [QuoteOrderAdjustment], { description: 'The cart promotions that take anything off' })
  adjustments: QuoteOrderAdjustment[];

  @Field(() => MoneyObject, { description: 'Sum of unit list price x quantity, before any discount, tax included' })
  subtotal: Decimal;

  @Field(() => MoneyObject, { description: 'Item and cart promotions: the savings' })
  discountTotal: Decimal;

  @Field(() => MoneyObject, { description: 'Tax included in the line totals' })
  taxTotal: Decimal;

  @Field(() => MoneyObject, { description: 'subtotal - discountTotal: the goods after promotions, before delivery' })
  total: Decimal;

  @Field(() => [UnpricedCartItem], { description: 'Lines left out because they cannot be sold' })
  unpricedItems: UnpricedCartItem[];
}
