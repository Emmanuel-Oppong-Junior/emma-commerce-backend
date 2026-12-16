import { Field, Int, ObjectType, OmitType } from '@nestjs/graphql';
import { Decimal } from '@prisma/client/runtime/client';
import { Currency } from '../../generated/prisma/client';
import { MoneyObject } from '../../commons/money/money.object';
import { CurrencyEnum } from '../../products/enums/product.enum';
import { QuoteAdjustment, QuoteLine } from '../entities/checkout-quote.entity';

@ObjectType({ description: 'A priced line of a counter sale; a line split by a flash sale cap has several' })
export class CounterSaleQuoteLine extends OmitType(QuoteLine, ['cartItemId'] as const) {
  @Field(() => Int, { description: 'The input line it prices (0-based)' })
  lineIndex: number;
}

@ObjectType({
  description:
    'A counter sale priced by the checkout engine. recordCounterSale charges exactly grandTotal when it is sent ' +
    'quoteHash and nothing changed',
})
export class CounterSaleQuote {
  @Field({ description: 'Pass to recordCounterSale; CONFLICT with reason QUOTE_CHANGED when anything priced changed' })
  quoteHash: string;

  @Field(() => CurrencyEnum)
  currency: Currency;

  @Field(() => Int)
  pricingVersion: number;

  @Field(() => [CounterSaleQuoteLine], { description: 'In input order' })
  lines: CounterSaleQuoteLine[];

  @Field(() => [QuoteAdjustment], { description: 'The cart promotions (the coupon among them) that take anything off' })
  adjustments: QuoteAdjustment[];

  @Field(() => MoneyObject, { description: 'Sum of unit list price x quantity, before any discount, tax included' })
  subtotal: Decimal;

  @Field(() => MoneyObject, { description: 'Item and cart promotions' })
  discountTotal: Decimal;

  @Field(() => MoneyObject, { description: 'Tax included in the line totals' })
  taxTotal: Decimal;

  @Field(() => MoneyObject, { description: 'What the customer pays' })
  grandTotal: Decimal;
}
