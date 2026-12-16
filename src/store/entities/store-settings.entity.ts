import { Field, GraphQLISODateTime, ID, Int, ObjectType } from '@nestjs/graphql';
import { CurrencyEnum } from '../../products/enums/product.enum';
import { GhanaRegion } from '../../addresses/enums/ghana-region.enum';

@ObjectType({ description: "The store's business address" })
export class StoreAddress {
  @Field()
  street: string;

  @Field(() => String, { nullable: true })
  area: string | null;

  @Field()
  city: string;

  @Field(() => GhanaRegion)
  region: GhanaRegion;

  @Field(() => String, { nullable: true, description: 'GhanaPost GPS digital address, XX-NNN(N)-NNNN' })
  ghanaPostGps: string | null;
}

@ObjectType({ description: 'The settings of the store this deployment serves' })
export class StoreSettings {
  @Field(() => ID)
  id: string;

  @Field()
  legalName: string;

  @Field()
  tradingName: string;

  @Field(() => String, { nullable: true, description: 'Taxpayer Identification Number' })
  tin: string | null;

  @Field()
  vatRegistered: boolean;

  @Field({ description: 'Whether product prices already include tax' })
  pricesIncludeTax: boolean;

  @Field(() => CurrencyEnum, { description: 'Currency of every price, charge and refund' })
  currency: CurrencyEnum;

  @Field(() => String, { nullable: true })
  supportEmail: string | null;

  @Field(() => String, { nullable: true })
  supportPhone: string | null;

  @Field(() => StoreAddress, {
    nullable: true,
    description: 'Business address for invoices, receipts, emails and the contact page; null until set',
  })
  businessAddress: StoreAddress | null;

  @Field(() => String, { nullable: true, description: 'Logo image URL (upload with POST /store/logo)' })
  logoUrl: string | null;

  @Field(() => Int, {
    description: 'Days after delivery goods may be returned in, unless their product type sets its own',
  })
  returnWindowDays: number;

  @Field(() => Int, {
    description: 'Hours a signed-in customer’s cart sits unchanged before the abandoned-cart reminder (P6-G.2)',
  })
  abandonedCartReminderDelayHours: number;

  @Field(() => GraphQLISODateTime)
  createdAt: Date;

  @Field(() => GraphQLISODateTime)
  updatedAt: Date;
}
