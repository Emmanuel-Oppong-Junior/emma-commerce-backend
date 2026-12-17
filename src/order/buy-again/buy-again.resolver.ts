import { Args, Field, ID, Int, Mutation, ObjectType, Resolver } from '@nestjs/graphql';
import { Cart } from '../../cart/entities/cart.entity';
import { ActiveUser } from '../../iam/authentication/decorators/active-user.decorator';
import { CustomerOnly } from '../../iam/authorization/policy.decorators';
import { BuyAgainService } from './buy-again.service';

@ObjectType({ description: 'A variant of the past order, with the units ordered' })
export class BuyAgainLine {
  @Field(() => ID)
  variantId: string;

  @Field({ description: 'The product name when ordered' })
  productName: string;

  @Field(() => String, { nullable: true })
  sku: string | null;

  @Field(() => Int)
  quantity: number;
}

@ObjectType()
export class SkippedBuyAgainLine extends BuyAgainLine {
  @Field({ description: "Why it was not added: addToCart's refusal (gone, no longer sold, not enough stock)" })
  reason: string;
}

@ObjectType({ description: 'What buyAgain put back in the cart and what it could not' })
export class BuyAgainResult {
  @Field(() => Cart, { nullable: true, description: 'The cart now; null when nothing was added and there is no cart' })
  cart: Cart | null;

  @Field(() => [BuyAgainLine])
  added: BuyAgainLine[];

  @Field(() => [SkippedBuyAgainLine])
  skipped: SkippedBuyAgainLine[];
}

@Resolver()
export class BuyAgainResolver {
  constructor(private readonly buyAgainService: BuyAgainService) {}

  @CustomerOnly()
  @Mutation(() => BuyAgainResult, {
    description:
      "Buy again (P10-O.5): adds each variant of the customer's own past order to their cart with the quantity " +
      'ordered, with the checks of addToCart; the lines it refuses are listed in skipped with the reason. ' +
      'NOT_FOUND for an order that is not theirs',
  })
  async buyAgain(@ActiveUser('id') userId: string, @Args('orderId', { type: () => ID }) orderId: string) {
    return this.buyAgainService.buyAgain(userId, orderId);
  }
}
