import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CartService } from '../../cart/cart.service';
import { OrdersService } from '../order.service';
import { ReorderLine, reorderLines } from './buy-again';

export interface BuyAgainOutcome {
  /** The cart after the lines were added; null when nothing was added and the customer has no cart. */
  cart: Awaited<ReturnType<CartService['getCart']>>;
  added: ReorderLine[];
  skipped: (ReorderLine & { reason: string })[];
}

/** "Buy again" (P10-O.5, UAT-039): a past order's lines back in the customer's cart. */
@Injectable()
export class BuyAgainService {
  constructor(
    private readonly orders: OrdersService,
    private readonly cart: CartService,
  ) {}

  /**
   * Adds each variant of the customer's own order to their cart with the quantity ordered, through addToCart (so
   * the same sale and stock checks); a line it refuses (gone, no longer sold, not enough stock) is skipped with
   * addToCart's message. NOT_FOUND for an order that is not theirs.
   */
  async buyAgain(userId: string, orderId: string): Promise<BuyAgainOutcome> {
    const order = await this.orders.getOrder(userId, orderId);
    const added: ReorderLine[] = [];
    const skipped: BuyAgainOutcome['skipped'] = [];
    for (const line of reorderLines(order.items)) {
      try {
        await this.cart.addToCart(userId, { variantId: line.variantId, quantity: line.quantity });
        added.push(line);
      } catch (error) {
        if (!(error instanceof BadRequestException || error instanceof NotFoundException)) throw error;
        skipped.push({ ...line, reason: error.message });
      }
    }
    return { cart: await this.cart.getCart(userId), added, skipped };
  }
}
