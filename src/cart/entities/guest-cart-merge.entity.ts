import { Field, ID, Int, ObjectType } from '@nestjs/graphql';

@ObjectType({ description: 'One line of a guest cart merged into the account cart at sign-in (UAT-034)' })
export class GuestCartMergeLine {
  @Field(() => ID)
  variantId: string;

  @Field(() => Int, { description: 'Units in the guest cart' })
  requestedQuantity: number;

  @Field(() => Int, {
    description: 'Units added to the account cart (fewer when the stock ran short, 0 when not on sale)',
  })
  addedQuantity: number;

  @Field(() => String, { nullable: true, description: 'Why fewer units were added; null when all were' })
  reason: string | null;
}

@ObjectType({ description: 'What happened to the guest cart sent with guestCartToken at sign-in (UAT-034)' })
export class GuestCartMerge {
  @Field({
    description:
      'False when the token named no live guest cart (expired, already merged or invalid); nothing was merged then',
  })
  cartFound: boolean;

  @Field(() => [GuestCartMergeLine], { description: 'Every line of the guest cart, in the order it was added' })
  lines: GuestCartMergeLine[];
}
