import { Field, Int, ObjectType } from '@nestjs/graphql';
import { Decimal } from '@prisma/client/runtime/client';
import { PromotionType } from '../../generated/prisma/client';
import { MoneyObject } from '../../commons/money/money.object';
import { GraphQLDecimal } from '../../commons/money/decimal.scalar';
import { PublicPromotion } from './promotion.entity';

@ObjectType({ description: 'A volume tier of a TIERED offer: from minQuantity units, one of its reductions' })
export class VariantOfferTier {
  @Field(() => Int, { description: 'Units of the targeted products in the cart, together, from which it applies' })
  minQuantity: number;

  @Field(() => GraphQLDecimal, { nullable: true, description: 'Percent off each unit (tierValueType PERCENT)' })
  percentOff: Decimal | null;

  @Field(() => MoneyObject, { nullable: true, description: 'Taken off each unit (tierValueType AMOUNT_OFF)' })
  amountOff: Decimal | null;

  @Field(() => MoneyObject, { nullable: true, description: 'The price of each unit (tierValueType FIXED_PRICE)' })
  unitPrice: Decimal | null;
}

@ObjectType({
  description:
    'A buy-X-get-Y or volume offer the variant takes part in, as its terms: checkout prices it on the whole cart',
})
export class VariantOffer {
  @Field(() => PublicPromotion)
  promotion: PublicPromotion;

  @Field(() => PromotionType, { description: 'BXGY or TIERED' })
  type: PromotionType;

  @Field(() => Int, { nullable: true, description: 'BXGY: units to buy per application' })
  buyQuantity: number | null;

  @Field(() => Int, { nullable: true, description: 'BXGY: reward units per application' })
  getQuantity: number | null;

  @Field(() => GraphQLDecimal, { nullable: true, description: 'BXGY: percent off each reward unit (100 = free)' })
  rewardPercentOff: Decimal | null;

  @Field(() => Int, { nullable: true, description: 'BXGY: at most this many applications per order; null = no limit' })
  maxApplications: number | null;

  @Field({ description: 'BXGY: units of this variant can be the reward (false: the reward is another product)' })
  rewardsThisVariant: boolean;

  @Field(() => [VariantOfferTier], { description: 'TIERED: the tiers, ascending; empty for BXGY' })
  tiers: VariantOfferTier[];
}
