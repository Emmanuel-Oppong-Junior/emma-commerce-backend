import { InputType, Field } from '@nestjs/graphql';
import { IsEmail, IsOptional, Matches } from 'class-validator';
import { CheckoutQuoteInput } from './checkout-quote.input';
import { GHANA_PHONE_FORMATS_DESCRIPTION, IsGhanaPhone } from '../../commons/phone/ghana-phone';

export const PLACEMENT_KEY_DESCRIPTION =
  'Optional, chosen by the client once per checkout attempt (8-100 letters, digits, "-" or "_"). Sending the same ' +
  'key again (a double submit or a retry after a lost answer) returns the order it placed instead of placing ' +
  'another or answering that the cart is empty';
export const PLACEMENT_KEY_PATTERN = /^[A-Za-z0-9_-]{8,100}$/;
export const PLACEMENT_KEY_MESSAGE = 'idempotencyKey must be 8-100 letters, digits, "-" or "_"';

@InputType()
export class CreateOrderInput extends CheckoutQuoteInput {
  @Field({ description: 'Contact email for order notifications' })
  @IsEmail({}, { message: 'contactEmail must be a valid email address' })
  contactEmail: string;

  @Field({ description: `Contact phone for delivery coordination: ${GHANA_PHONE_FORMATS_DESCRIPTION}` })
  @IsGhanaPhone()
  contactPhone: string;

  @Field({
    description:
      'quoteHash from checkoutQuote for the same fulfilment and coupon. The order is placed only if the cart still ' +
      'prices to that quote; otherwise CONFLICT with reason QUOTE_CHANGED',
  })
  @Matches(/^[0-9a-f]{64}$/, { message: 'quoteHash must be the quoteHash returned by checkoutQuote' })
  quoteHash: string;

  @Field(() => String, { nullable: true, description: PLACEMENT_KEY_DESCRIPTION })
  @IsOptional()
  @Matches(PLACEMENT_KEY_PATTERN, { message: PLACEMENT_KEY_MESSAGE })
  idempotencyKey?: string;
}
