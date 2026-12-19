import { Field, ID, InputType, Int, registerEnumType } from '@nestjs/graphql';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Decimal } from '@prisma/client/runtime/client';
import { DecimalInputField, IsMoneyAmount } from '../../commons/money/decimal.scalar';
import { GHANA_PHONE_FORMATS_DESCRIPTION, IsGhanaPhone } from '../../commons/phone/ghana-phone';
import { PLACEMENT_KEY_MESSAGE, PLACEMENT_KEY_PATTERN } from '../dto/create-order.input';
import { COUNTER_SALE_MAX_LINES, CounterPaymentMethod } from './counter-sale-rules';

registerEnumType(CounterPaymentMethod, {
  name: 'CounterPaymentMethod',
  description:
    "How the customer at the counter pays: cash into the till, or mobile money to the shop's merchant number",
});

@InputType({ description: 'One line of a counter sale; each variant on one line' })
export class CounterSaleLineInput {
  @Field(() => ID)
  @IsString()
  @IsNotEmpty()
  variantId: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  @Max(1000)
  quantity: number;

  @Field(() => [String], {
    nullable: true,
    description:
      'Serial-tracked variants: the serial of each unit handed over (one per unit). Ignored by counterSaleQuote',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  serials?: string[];
}

@InputType({ description: 'What counterSaleQuote prices: lines picked up at the shop, for a customer or a walk-in' })
export class CounterSaleQuoteInput {
  @Field(() => ID, { description: "The shop's pickup point; the stock comes from its fulfilment locations" })
  @IsString()
  @IsNotEmpty()
  pickupLocationId: string;

  @Field(() => [CounterSaleLineInput])
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(COUNTER_SALE_MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => CounterSaleLineInput)
  lines: CounterSaleLineInput[];

  @Field(() => ID, {
    nullable: true,
    description: "The customer's account: priced as them (groups, price lists, their promotions); none = a walk-in",
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  customerId?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  couponCode?: string;
}

@InputType({ description: 'recordCounterSale: the quoted sale, how it was paid and who bought it' })
export class RecordCounterSaleInput extends CounterSaleQuoteInput {
  @Field({ description: 'quoteHash from counterSaleQuote for the same lines, customer and coupon' })
  @Matches(/^[0-9a-f]{64}$/, { message: 'quoteHash must be the quoteHash returned by counterSaleQuote' })
  quoteHash: string;

  @Field(() => CounterPaymentMethod)
  @IsEnum(CounterPaymentMethod)
  paymentMethod: CounterPaymentMethod;

  @DecimalInputField({
    nullable: true,
    description: 'CASH only: the cash handed over (default exactly the total); the change is the difference',
  })
  @IsOptional()
  @IsMoneyAmount()
  amountTendered?: Decimal;

  @Field({
    nullable: true,
    description: "MOBILE_MONEY only, required: the payer's transaction reference from the shop's merchant wallet",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  mobileMoneyReference?: string;

  @Field({ nullable: true, description: 'A walk-in (no customerId): the name for the receipt, optional' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  walkInName?: string;

  @Field({
    nullable: true,
    description: `A walk-in (no customerId): their phone, optional, not verified. ${GHANA_PHONE_FORMATS_DESCRIPTION}`,
  })
  @IsOptional()
  @IsGhanaPhone()
  walkInPhone?: string;

  @Field(() => String, {
    nullable: true,
    description:
      'Optional, chosen by the till once per sale (8-100 letters, digits, "-" or "_"; scoped to the cashier). Sending ' +
      'the same key again (a double click or a retry after a lost answer) returns the sale it recorded instead of ' +
      'recording another',
  })
  @IsOptional()
  @Matches(PLACEMENT_KEY_PATTERN, { message: PLACEMENT_KEY_MESSAGE })
  idempotencyKey?: string;
}
