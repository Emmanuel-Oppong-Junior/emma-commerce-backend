import { Field, ID, Int, ObjectType } from '@nestjs/graphql';
import { Decimal } from '@prisma/client/runtime/client';
import { MoneyObject } from '../../commons/money/money.object';
import { listSize } from '../../commons/graphql/query-limits';
import { GhanaRegion } from '../../addresses/enums/ghana-region.enum';
import { DeliveryServiceLevel, ZoneAreaLevel } from '../enums/delivery.enums';

// Query cost hints (UAT-003): one active rule per service level (two levels), a handful of weight bands. Both lists
// are loaded with the zone in one query.
const RATE_RULES_COST_SIZE = 2;
const WEIGHT_BANDS_COST_SIZE = 5;

@ObjectType({ description: 'A region, a town, or an area within a town that a zone delivers to' })
export class ZoneAreaEntity {
  @Field(() => ID)
  id: string;

  @Field(() => ZoneAreaLevel)
  level: ZoneAreaLevel;

  @Field(() => GhanaRegion, { nullable: true })
  region: GhanaRegion | null;

  @Field(() => String, { nullable: true, description: 'As staff typed it (trimmed); matched by its normalised form' })
  town: string | null;

  @Field(() => String, { nullable: true, description: 'Within town, as staff typed it (trimmed)' })
  area: string | null;

  @Field({
    description:
      'What addresses are matched on, unique across zones: REGION:<REGION>, TOWN:[<REGION>|]<town>, ' +
      'AREA:[<REGION>|]<town>|<area>, towns and areas lower case without accents or punctuation',
  })
  matchKey: string;
}

@ObjectType()
export class WeightBandEntity {
  @Field(() => Int)
  fromGrams: number;

  @Field(() => MoneyObject)
  fee: Decimal;
}

@ObjectType({ description: "A zone's delivery fee for one service level" })
export class RateRuleEntity {
  @Field(() => ID)
  id: string;

  @Field(() => ID)
  zoneId: string;

  @Field(() => DeliveryServiceLevel)
  serviceLevel: DeliveryServiceLevel;

  @Field(() => MoneyObject, { description: 'Fee below every weight band' })
  baseFee: Decimal;

  @Field(() => MoneyObject, {
    nullable: true,
    description: 'Delivery is free once the merchandise total after promotions (tax included) reaches this',
  })
  freeAbove: Decimal | null;

  @Field(() => [WeightBandEntity], {
    description: 'Ascending; the heaviest band the cart reaches sets the fee',
    complexity: listSize(WEIGHT_BANDS_COST_SIZE),
  })
  weightBands: WeightBandEntity[];

  @Field()
  isActive: boolean;

  @Field()
  createdAt: Date;

  @Field()
  updatedAt: Date;
}

@ObjectType()
export class ShippingZoneEntity {
  @Field(() => ID)
  id: string;

  @Field({ description: 'Unique name for this shipping zone' })
  name: string;

  @Field(() => [ZoneAreaEntity], { description: 'The regions, towns and areas the zone delivers to' })
  areas: ZoneAreaEntity[];

  @Field(() => [RateRuleEntity], {
    description: 'Delivery fees per service level (activeShippingZones lists the active ones only)',
    complexity: listSize(RATE_RULES_COST_SIZE),
  })
  rateRules: RateRuleEntity[];

  @Field({ description: 'Whether this zone is currently active' })
  isActive: boolean;

  @Field({ description: 'Whether cash on delivery may be chosen for deliveries to this zone' })
  codEnabled: boolean;

  @Field()
  createdAt: Date;

  @Field()
  updatedAt: Date;
}
