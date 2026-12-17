import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CartService } from '../../cart/cart.service';
import { OrdersService } from '../order.service';
import { BuyAgainService } from './buy-again.service';

describe('BuyAgainService', () => {
  const item = (variantId: string, quantity: number) => ({
    variantId,
    productName: `P-${variantId}`,
    sku: null,
    quantity,
  });
  const orders = { getOrder: jest.fn() };
  const cart = { addToCart: jest.fn(), getCart: jest.fn() };
  const service = new BuyAgainService(orders as unknown as OrdersService, cart as unknown as CartService);

  beforeEach(() => jest.resetAllMocks());

  it("adds each variant with the units ordered and reports addToCart's refusals", async () => {
    orders.getOrder.mockResolvedValue({ items: [item('a', 1), item('gone', 1), item('a', 2), item('low', 5)] });
    cart.addToCart.mockImplementation(async (_userId: string, { variantId }: { variantId: string }) => {
      if (variantId === 'gone') throw new NotFoundException('Variant "gone" not found');
      if (variantId === 'low') throw new BadRequestException('Only 2 in stock');
    });
    cart.getCart.mockResolvedValue({ id: 'cart1', items: [] });

    const outcome = await service.buyAgain('u1', 'o1');

    expect(orders.getOrder).toHaveBeenCalledWith('u1', 'o1');
    expect(cart.addToCart).toHaveBeenCalledWith('u1', { variantId: 'a', quantity: 3 });
    expect(outcome.added).toEqual([item('a', 3)]);
    expect(outcome.skipped).toEqual([
      { ...item('gone', 1), reason: 'Variant "gone" not found' },
      { ...item('low', 5), reason: 'Only 2 in stock' },
    ]);
    expect(outcome.cart).toEqual({ id: 'cart1', items: [] });
  });

  it('lets other failures through', async () => {
    orders.getOrder.mockResolvedValue({ items: [item('a', 1)] });
    cart.addToCart.mockRejectedValue(new Error('database down'));

    await expect(service.buyAgain('u1', 'o1')).rejects.toThrow('database down');
  });
});
