import { Field, ID, Int, ObjectType } from '@nestjs/graphql';
import { Decimal } from '@prisma/client/runtime/client';
import { GraphQLJSONObject } from 'graphql-type-json';
import { Currency, OrderAdjustmentType } from '../../generated/prisma/client';
import { MoneyObject } from '../../commons/money/money.object';
import { GraphQLDecimal } from '../../commons/money/decimal.scalar';
import { CurrencyEnum } from '../../products/enums/product.enum';
import { OrderAdjustmentTypeEnum } from '../enums/order.enum';
import { CashOnDeliveryAvailability } from '../../cod/cod-risk.entities';
import { DeliveryServiceLevel } from '../../shipping-zones/enums/delivery.enums';
import { AvailableDeliverySlot } from '../../shipping-zones/slots/delivery-slots.types';

@ObjectType({ description: "A service level the address's zone offers, with its fee for this cart" })
export class DeliveryOption {
  @Field(() => DeliveryServiceLevel)
  serviceLevel: DeliveryServiceLevel;

  @Field(() => MoneyObject, { description: 'The fee before free-shipping promotions' })
  fee: Decimal;

  @Field(() => Int, {
    nullable: true,
    description: 'The weight band charged (its lower bound in grams); null when below every band (the base fee)',
  })
  weightBandFromGrams: number | null;

  @Field({ description: "The merchandise total after promotions reached the rule's free-above threshold" })
  freeAboveReached: boolean;
}

@ObjectType({ description: 'How the delivery fee of the quote was set' })
export class QuoteDelivery extends DeliveryOption {
  @Field(() => ID)
  zoneId: string;

  @Field()
  zoneName: string;

  @Field(() => ID, { description: 'The rate rule charged' })
  rateRuleId: string;

  @Field(() => Int, { description: 'The cart weight priced: variant weight x quantity (no weight counts 0 g)' })
  weightGrams: number;

  @Field(() => AvailableDeliverySlot, { nullable: true, description: 'The delivery slot booked, when one was chosen' })
  slot: AvailableDeliverySlot | null;
}

@ObjectType({ description: 'A tax included in a quote line' })
export class QuoteTaxLine {
  @Field(() => ID, { description: 'The tax rate it comes from' })
  taxId: string;

  @Field()
  name: string;

  @Field(() => GraphQLDecimal, { description: 'Rate as a decimal (e.g., 0.15 for 15%)' })
  rate: Decimal;

  @Field(() => MoneyObject, { description: 'The line amount without tax that the rate applies to' })
  base: Decimal;

  @Field(() => MoneyObject)
  amount: Decimal;
}

@ObjectType({
  description:
    "A promotion taken off a quote line (already in the line's unitDiscount) or off the delivery fee (shippingAdjustments)",
})
export class QuoteAdjustment {
  @Field(() => OrderAdjustmentTypeEnum)
  type: OrderAdjustmentType;

  @Field(() => ID, { description: 'The discount it comes from' })
  sourceId: string;

  @Field(() => String, { nullable: true })
  code: string | null;

  @Field(() => String, {
    nullable: true,
    description: 'The promotion\'s name customers see (e.g. "Buy 2 cables, get 1 free"); null if unknown',
  })
  promotionName: string | null;

  @Field(() => MoneyObject, { description: 'Signed amount: reductions are negative' })
  amount: Decimal;
}

@ObjectType({ description: "A cart line's share of an order-level adjustment" })
export class QuoteAllocation {
  @Field(() => ID)
  cartItemId: string;

  @Field(() => MoneyObject, { description: 'Signed share: reductions are negative' })
  amount: Decimal;
}

@ObjectType({ description: 'An order-level reduction (the coupon), split over the lines by largest remainder' })
export class QuoteOrderAdjustment {
  @Field(() => OrderAdjustmentTypeEnum)
  type: OrderAdjustmentType;

  @Field(() => ID, { description: 'The coupon it comes from' })
  sourceId: string;

  @Field(() => String, { nullable: true, description: 'Coupon code' })
  code: string | null;

  @Field(() => String, {
    nullable: true,
    description: 'The promotion\'s name customers see (e.g. "Buy 2 cables, get 1 free"); null if unknown',
  })
  promotionName: string | null;

  @Field(() => MoneyObject, { description: 'Signed amount: reductions are negative' })
  amount: Decimal;

  @Field(() => [QuoteAllocation], { description: "Each line's share; the shares add up exactly to amount" })
  allocations: QuoteAllocation[];
}

@ObjectType({
  description:
    'Units of one cart line that pay the same price. A cart line is one quote line, unless a promotion reduces only ' +
    "some of its units (a flash sale's last units): then it has two or more, the reduced units first",
})
export class QuoteLine {
  @Field(() => ID, { description: 'The cart line it prices; a split cart line has several quote lines' })
  cartItemId: string;

  @Field(() => ID)
  variantId: string;

  @Field(() => ID)
  productId: string;

  @Field()
  productName: string;

  @Field()
  sku: string;

  @Field(() => GraphQLJSONObject, { nullable: true, description: 'Option values, e.g. { size: "M" }' })
  optionValues: Record<string, unknown> | null;

  @Field(() => Int)
  quantity: number;

  @Field(() => MoneyObject, {
    description:
      "Price of one unit before promotions, tax included: the customer's price-list price or the normal price",
  })
  unitListPrice: Decimal;

  @Field({
    description:
      "unitListPrice comes from one of the customer's B2B price lists (the quantity of the variant reached its minimum)",
  })
  fromPriceList: boolean;

  @Field(() => MoneyObject, { description: 'Item discount taken off one unit' })
  unitDiscount: Decimal;

  @Field(() => MoneyObject, { description: 'One unit after its discount, without tax, as if bought alone' })
  unitNet: Decimal;

  @Field(() => MoneyObject, {
    description: "Tax included in one discounted unit bought alone; the line's own tax is lineTax",
  })
  unitTax: Decimal;

  @Field(() => MoneyObject, { description: '(unitListPrice - unitDiscount) x quantity, tax included' })
  lineTotal: Decimal;

  @Field(() => MoneyObject, {
    description: 'The line without tax, split on the line total: lineNet + lineTax = lineTotal',
  })
  lineNet: Decimal;

  @Field(() => MoneyObject, {
    description: 'Tax included in the line (the sum of its taxLines); may differ from unitTax x quantity by a pesewa',
  })
  lineTax: Decimal;

  @Field(() => [QuoteAdjustment])
  adjustments: QuoteAdjustment[];

  @Field(() => [QuoteTaxLine])
  taxLines: QuoteTaxLine[];
}

@ObjectType({ description: "The customer's loyalty points at this checkout (P6-L.1)" })
export class CheckoutLoyalty {
  @Field(() => Int, { description: 'Points the customer can spend now' })
  balance: number;

  @Field(() => Int, {
    description:
      'The most points redeemPoints may be on this cart (balance, minimum and the cap on the goods after promotions); ' +
      '0 when points cannot be redeemed',
  })
  redeemablePoints: number;

  @Field(() => Int, { description: 'The points redeemed in this quote (redeemPoints); 0 when none' })
  pointsRedeemed: number;

  @Field(() => MoneyObject, { description: 'What the points redeemed take off the goods (already in discountTotal)' })
  amount: Decimal;
}

@ObjectType({
  description:
    'The cart priced for checkout. createOrder charges exactly grandTotal when it is sent quoteHash and nothing changed',
})
export class CheckoutQuote {
  @Field({
    description:
      'Pass to createOrder. It covers every value that determines the charge; createOrder fails with CONFLICT ' +
      '(reason QUOTE_CHANGED) when any of them changed',
  })
  quoteHash: string;

  @Field(() => CurrencyEnum)
  currency: Currency;

  @Field(() => Int, { description: 'The pricing rules that produced the quote' })
  pricingVersion: number;

  @Field(() => [QuoteLine], { description: 'In cart order' })
  lines: QuoteLine[];

  @Field(() => [QuoteOrderAdjustment], {
    description: 'The cart promotions (the coupon among them) that take anything off',
  })
  adjustments: QuoteOrderAdjustment[];

  @Field(() => [QuoteAdjustment], {
    description: 'The free-shipping promotions that take anything off the delivery fee (already in shippingTotal)',
  })
  shippingAdjustments: QuoteAdjustment[];

  @Field(() => MoneyObject, { description: 'Sum of unit list price x quantity, before any discount, tax included' })
  subtotal: Decimal;

  @Field(() => MoneyObject, {
    description:
      'Item and cart promotions and redeemed loyalty points (merchandise only; shipping ones are in shippingTotal)',
  })
  discountTotal: Decimal;

  @Field(() => MoneyObject, { description: 'Tax included in the line totals' })
  taxTotal: Decimal;

  @Field(() => MoneyObject, { description: 'The delivery fee after free-shipping promotions (0 for pickup)' })
  shippingTotal: Decimal;

  @Field(() => MoneyObject, {
    description: 'The amount createOrder will charge: subtotal - discountTotal + shippingTotal',
  })
  grandTotal: Decimal;

  @Field(() => CashOnDeliveryAvailability, {
    description:
      'Whether this checkout could be paid on delivery, whatever paymentMethod was asked for; when not, the first ' +
      'gate refusing it (createOrder refuses it with that gate, online payment stays open)',
  })
  cashOnDelivery: CashOnDeliveryAvailability;

  @Field(() => QuoteDelivery, {
    nullable: true,
    description: 'DELIVERY: the zone, service level and fee priced (shippingTotal is after free-shipping promotions)',
  })
  delivery: QuoteDelivery | null;

  @Field(() => [DeliveryOption], {
    description:
      "DELIVERY: every service level the address's zone offers, with its fee for this cart; empty for PICKUP",
  })
  deliveryOptions: DeliveryOption[];

  @Field(() => [AvailableDeliverySlot], {
    description:
      "STANDARD delivery: the zone's delivery slots of the next 7 days (Africa/Accra), full ones with remaining 0; " +
      'empty for EXPRESS, PICKUP and zones without slots',
  })
  deliverySlots: AvailableDeliverySlot[];

  @Field({ description: 'createOrder needs a deliverySlot (STANDARD delivery to a zone with slots)' })
  deliverySlotRequired: boolean;

  @Field(() => CheckoutLoyalty, { nullable: true, description: "The customer's loyalty points; null for a guest" })
  loyalty: CheckoutLoyalty | null;
}
