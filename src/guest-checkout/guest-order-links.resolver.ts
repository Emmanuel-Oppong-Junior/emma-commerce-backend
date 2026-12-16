import { Args, ID, Mutation, Resolver } from '@nestjs/graphql';
import { ActiveUser } from '../iam/authentication/decorators/active-user.decorator';
import { RequirePermission } from '../iam/authorization/policy.decorators';
import { GuestOrderLinksService } from './guest-order-links.service';

/** Staff side of a lost guest order link (P10-K.2). */
@Resolver()
export class GuestOrderLinksResolver {
  constructor(private readonly links: GuestOrderLinksService) {}

  @RequirePermission('order.view')
  @Mutation(() => Boolean, {
    description:
      "Text a guest order's access link again to the phone it was placed with (never shown to staff). NOT_FOUND for " +
      'an unknown order; BAD_REQUEST with reason NOT_A_GUEST_ORDER for an order of (or attached to) an account. Audited',
  })
  async resendGuestOrderLink(
    @ActiveUser('id') actorId: string,
    @Args('orderId', { type: () => ID }) orderId: string,
  ): Promise<boolean> {
    await this.links.resendLink(orderId, actorId);
    return true;
  }
}
