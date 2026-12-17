import { Field, ID, Int, ObjectType } from '@nestjs/graphql';

@ObjectType({ description: 'A variant at or below its low-stock threshold at an active location (staff)' })
export class LowStockLine {
  @Field(() => ID)
  variantId: string;

  @Field()
  sku: string;

  @Field(() => ID)
  productId: string;

  @Field()
  productName: string;

  @Field(() => ID)
  locationId: string;

  @Field()
  locationName: string;

  @Field(() => Int)
  onHand: number;

  @Field(() => Int)
  reserved: number;

  @Field(() => Int, { description: 'onHand - reserved at this location' })
  available: number;

  @Field(() => Int, { description: 'The variant’s threshold, or the default when it has none' })
  threshold: number;

  @Field({ description: 'Whether an alert waits for the next digest email' })
  alertPending: boolean;
}
