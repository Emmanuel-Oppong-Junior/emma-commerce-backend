import { Parent, ResolveField, Resolver } from '@nestjs/graphql';
import { Cart } from '../cart/entities/cart.entity';
import { GuestCart } from '../guest-checkout/guest-checkout.entities';
import { CartSummary } from './entities/cart-summary.entity';
import { OrdersService } from './order.service';

const SUMMARY_DESCRIPTION =
  'The cart priced before delivery (P10-O.4): each line after promotions, the promotions named, subtotal, savings ' +
  'and tax. Without a coupon, points or delivery fee; checkoutQuote prices those';

// The parent query already limits the cart to its owner (Bearer cart, guest cart token).
@Resolver(() => Cart)
export class CartSummaryResolver {
  constructor(private readonly orders: OrdersService) {}

  @ResolveField(() => CartSummary, { description: SUMMARY_DESCRIPTION })
  async summary(@Parent() cart: Cart) {
    return this.orders.cartSummary({ userId: cart.userId }, cart.items);
  }
}

@Resolver(() => GuestCart)
export class GuestCartSummaryResolver {
  constructor(private readonly orders: OrdersService) {}

  @ResolveField(() => CartSummary, { description: SUMMARY_DESCRIPTION })
  async summary(@Parent() cart: GuestCart) {
    return this.orders.cartSummary({ guestCartId: cart.id }, cart.items);
  }
}
