import { Test, TestingModule } from '@nestjs/testing';
import { CartService } from './cart.service';
import { CartRepository } from './cart.repository';
import { AddToCartInput } from './dto/add-to-cart.input';
import { UpdateCartItemInput } from './dto/update-cart.input';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Cart, CartItem, Prisma } from '../generated/prisma/client';

const mockCartRepository = {
  findByUser: jest.fn(),
  findOrCreate: jest.fn(),
  findVariant: jest.fn(),
  findExpiredLotUnits: jest.fn(),
  findCartItem: jest.fn(),
  upsertCartItem: jest.fn(),
  updateCartItem: jest.fn(),
  deleteCartItem: jest.fn(),
  deleteAllCartItems: jest.fn(),
  claimGuest: jest.fn(),
};

describe('CartService', () => {
  let service: CartService;
  let cartRepository: jest.Mocked<CartRepository>;

  const mockUserId = 'user1';
  const fixedDate = new Date('2025-03-18T00:00:00.000Z');
  const mockProduct = {
    id: 'prod1',
    name: 'T-Shirt',
    status: 'PUBLISHED',
    categoryId: 'cat1',
    createdAt: fixedDate,
    updatedAt: fixedDate,
    images: [],
  };
  const mockVariant = {
    id: 'var1',
    productId: 'prod1',
    sku: 'TSHIRT-M',
    price: new Prisma.Decimal('19.99'),
    stockLevels: [{ onHand: 100, reserved: 0, locationId: 'loc_main' }],
    isActive: true,
    product: mockProduct,
  };
  const mockCartItem: CartItem = {
    id: 'item1',
    cartId: 'cart1',
    productId: 'prod1',
    variantId: 'var1',
    quantity: 2,
    createdAt: fixedDate,
    updatedAt: fixedDate,
  } as CartItem;
  const mockCart: Cart & { items: CartItem[] } = {
    id: 'cart1',
    userId: mockUserId,
    items: [{ ...mockCartItem, product: mockProduct }] as unknown as CartItem[],
    createdAt: fixedDate,
    updatedAt: fixedDate,
    guestTokenHash: null,
    guestExpiresAt: null,
    guestPhone: null,
    guestPhoneVerifiedAt: null,
  };
  const emptyCart: Cart & { items: CartItem[] } = { ...mockCart, items: [] };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [CartService, { provide: CartRepository, useValue: mockCartRepository }],
    }).compile();

    service = module.get<CartService>(CartService);
    cartRepository = module.get<CartRepository>(CartRepository) as jest.Mocked<CartRepository>;
    jest.resetAllMocks();
    mockCartRepository.findExpiredLotUnits.mockResolvedValue([]);
  });

  describe('getCart', () => {
    it("should retrieve the user's cart successfully", async () => {
      mockCartRepository.findByUser.mockResolvedValue(mockCart);

      const result = await service.getCart(mockUserId);

      expect(cartRepository.findByUser).toHaveBeenCalledWith(mockUserId);
      expect(result).toEqual(mockCart);
    });

    it('should return null if cart does not exist', async () => {
      mockCartRepository.findByUser.mockResolvedValue(null);

      const result = await service.getCart(mockUserId);

      expect(result).toBeNull();
    });
  });

  describe('addToCart', () => {
    const addInput: AddToCartInput = { variantId: 'var1', quantity: 2 };

    it('should add a new variant to the cart successfully, priced from the variant', async () => {
      mockCartRepository.findVariant.mockResolvedValue(mockVariant);
      mockCartRepository.findOrCreate.mockResolvedValue({ id: 'cart1', userId: mockUserId });
      mockCartRepository.findCartItem.mockResolvedValue(null);
      mockCartRepository.upsertCartItem.mockResolvedValue(undefined);
      mockCartRepository.findByUser.mockResolvedValue(mockCart);

      const result = await service.addToCart(mockUserId, addInput);

      expect(cartRepository.findVariant).toHaveBeenCalledWith('var1');
      expect(cartRepository.findOrCreate).toHaveBeenCalledWith(mockUserId);
      expect(cartRepository.findCartItem).toHaveBeenCalledWith('cart1', 'var1');
      expect(cartRepository.upsertCartItem).toHaveBeenCalledWith(undefined, 'cart1', mockVariant, mockVariant.price, 2);
      expect(result).toEqual(mockCart);
    });

    it('merges the quantity into the existing line for the same variant', async () => {
      mockCartRepository.findVariant.mockResolvedValue(mockVariant);
      mockCartRepository.findOrCreate.mockResolvedValue({ id: 'cart1', userId: mockUserId });
      mockCartRepository.findCartItem.mockResolvedValue({ id: 'item1', quantity: 1 });
      mockCartRepository.upsertCartItem.mockResolvedValue(undefined);
      mockCartRepository.findByUser.mockResolvedValue(mockCart);

      await service.addToCart(mockUserId, addInput);

      expect(cartRepository.upsertCartItem).toHaveBeenCalledWith('item1', 'cart1', mockVariant, mockVariant.price, 3);
    });

    it('should throw NotFoundException if variant does not exist', async () => {
      mockCartRepository.findVariant.mockResolvedValue(null);

      await expect(service.addToCart(mockUserId, addInput)).rejects.toThrow(
        new NotFoundException(`Variant "var1" not found`),
      );
    });

    it("checks stock against the variant's available stock", async () => {
      mockCartRepository.findVariant.mockResolvedValue({
        ...mockVariant,
        stockLevels: [{ onHand: 4, reserved: 3, locationId: 'loc_main' }],
      });
      mockCartRepository.findOrCreate.mockResolvedValue({ id: 'cart1', userId: mockUserId });
      mockCartRepository.findCartItem.mockResolvedValue(null);

      await expect(service.addToCart(mockUserId, { variantId: 'var1', quantity: 5 })).rejects.toThrow(
        new BadRequestException('Cannot add 5 of "T-Shirt" (TSHIRT-M) to cart; only 1 in stock'),
      );
      expect(cartRepository.upsertCartItem).not.toHaveBeenCalled();
    });

    it('leaves the units of expired lots out of the stock (P4-C.1)', async () => {
      mockCartRepository.findVariant.mockResolvedValue({
        ...mockVariant,
        product: { ...mockVariant.product, trackLots: true },
        stockLevels: [{ onHand: 5, reserved: 0, locationId: 'loc_main' }],
      });
      mockCartRepository.findExpiredLotUnits.mockResolvedValue([
        { variantId: 'var1', locationId: 'loc_main', units: 3 },
      ]);
      mockCartRepository.findOrCreate.mockResolvedValue({ id: 'cart1', userId: mockUserId });
      mockCartRepository.findCartItem.mockResolvedValue(null);

      await expect(service.addToCart(mockUserId, { variantId: 'var1', quantity: 3 })).rejects.toThrow(
        new BadRequestException('Cannot add 3 of "T-Shirt" (TSHIRT-M) to cart; only 2 in stock'),
      );
      expect(mockCartRepository.findExpiredLotUnits).toHaveBeenCalledWith(['var1'], expect.any(Date));
    });

    it('counts the quantity already in the cart against the variant stock', async () => {
      mockCartRepository.findVariant.mockResolvedValue({
        ...mockVariant,
        stockLevels: [{ onHand: 3, reserved: 0, locationId: 'loc_main' }],
      });
      mockCartRepository.findOrCreate.mockResolvedValue({ id: 'cart1', userId: mockUserId });
      mockCartRepository.findCartItem.mockResolvedValue({ id: 'item1', quantity: 2 });

      const refusal = service.addToCart(mockUserId, addInput);
      await expect(refusal).rejects.toBeInstanceOf(BadRequestException);
      await expect(refusal).rejects.toMatchObject({
        response: {
          message: 'Cannot add 2 of "T-Shirt" (TSHIRT-M): 2 already in your cart and only 3 in stock',
          extensions: { reason: 'INSUFFICIENT_STOCK', variantId: 'var1', requested: 2, inCart: 2, available: 3 },
        },
      });
      expect(cartRepository.upsertCartItem).not.toHaveBeenCalled();
    });

    it('names the units asked for, none in the cart, when the cart has none of the variant', async () => {
      mockCartRepository.findVariant.mockResolvedValue({
        ...mockVariant,
        stockLevels: [{ onHand: 8, reserved: 0, locationId: 'loc_main' }],
      });
      mockCartRepository.findOrCreate.mockResolvedValue({ id: 'cart1', userId: mockUserId });
      mockCartRepository.findCartItem.mockResolvedValue(null);

      await expect(service.addToCart(mockUserId, { variantId: 'var1', quantity: 13 })).rejects.toMatchObject({
        response: {
          message: 'Cannot add 13 of "T-Shirt" (TSHIRT-M) to cart; only 8 in stock',
          extensions: { reason: 'INSUFFICIENT_STOCK', requested: 13, inCart: 0, available: 8 },
        },
      });
    });

    it('should throw BadRequestException if product is archived', async () => {
      mockCartRepository.findVariant.mockResolvedValue({
        ...mockVariant,
        product: { ...mockProduct, status: 'ARCHIVED' },
      });

      await expect(service.addToCart(mockUserId, addInput)).rejects.toThrow(BadRequestException);
    });

    it('refuses a variant of an unpublished product, without touching the cart', async () => {
      mockCartRepository.findVariant.mockResolvedValue({
        ...mockVariant,
        product: { ...mockProduct, status: 'DRAFT' },
      });

      await expect(service.addToCart(mockUserId, addInput)).rejects.toThrow(
        new BadRequestException('"T-Shirt" (TSHIRT-M) is not on sale'),
      );
      expect(cartRepository.findOrCreate).not.toHaveBeenCalled();
      expect(cartRepository.upsertCartItem).not.toHaveBeenCalled();
    });

    it('refuses an archived variant', async () => {
      mockCartRepository.findVariant.mockResolvedValue({ ...mockVariant, isActive: false });

      await expect(service.addToCart(mockUserId, addInput)).rejects.toThrow(
        new BadRequestException('"T-Shirt" (TSHIRT-M) is no longer sold'),
      );
      expect(cartRepository.upsertCartItem).not.toHaveBeenCalled();
    });

    it('refuses a variant with no price', async () => {
      mockCartRepository.findVariant.mockResolvedValue({ ...mockVariant, price: null });

      await expect(service.addToCart(mockUserId, addInput)).rejects.toThrow(
        new BadRequestException('"T-Shirt" (TSHIRT-M) has no price and cannot be sold'),
      );
      expect(cartRepository.upsertCartItem).not.toHaveBeenCalled();
    });
  });

  describe('updateCartItem', () => {
    const updateInput: UpdateCartItemInput = { cartItemId: 'item1', quantity: 3 };

    it('should update cart item quantity successfully', async () => {
      mockCartRepository.findByUser.mockResolvedValueOnce(mockCart).mockResolvedValueOnce(mockCart);
      mockCartRepository.findVariant.mockResolvedValue(mockVariant);
      mockCartRepository.updateCartItem.mockResolvedValue({ ...mockCartItem, quantity: 3 });

      const result = await service.updateCartItem(mockUserId, updateInput);

      expect(cartRepository.findVariant).toHaveBeenCalledWith('var1');
      expect(cartRepository.updateCartItem).toHaveBeenCalledWith('item1', { quantity: 3 });
      expect(result).toEqual(mockCart);
    });

    it('should remove cart item if quantity is 0', async () => {
      mockCartRepository.findByUser.mockResolvedValueOnce(mockCart).mockResolvedValueOnce(emptyCart);
      mockCartRepository.deleteCartItem.mockResolvedValue(undefined);

      const result = await service.updateCartItem(mockUserId, { cartItemId: 'item1', quantity: 0 });

      expect(cartRepository.deleteCartItem).toHaveBeenCalledWith('item1');
      expect(result).toEqual(emptyCart);
    });

    it('should throw NotFoundException if cart does not exist', async () => {
      mockCartRepository.findByUser.mockResolvedValue(null);

      await expect(service.updateCartItem(mockUserId, updateInput)).rejects.toThrow(
        new NotFoundException('Cart not found'),
      );
    });

    it('should throw NotFoundException if cart item does not exist', async () => {
      mockCartRepository.findByUser.mockResolvedValue({ ...mockCart, items: [] });

      await expect(service.updateCartItem(mockUserId, updateInput)).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if quantity exceeds stock', async () => {
      mockCartRepository.findByUser.mockResolvedValue(mockCart);
      mockCartRepository.findVariant.mockResolvedValue({
        ...mockVariant,
        stockLevels: [{ onHand: 1, reserved: 0, locationId: 'loc_main' }],
      });

      await expect(service.updateCartItem(mockUserId, { cartItemId: 'item1', quantity: 5 })).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('removeFromCart', () => {
    it('should remove a cart item successfully', async () => {
      mockCartRepository.findByUser.mockResolvedValueOnce(mockCart).mockResolvedValueOnce(emptyCart);
      mockCartRepository.deleteCartItem.mockResolvedValue(undefined);

      const result = await service.removeFromCart(mockUserId, 'item1');

      expect(cartRepository.deleteCartItem).toHaveBeenCalledWith('item1');
      expect(result).toEqual(emptyCart);
    });

    it('should throw NotFoundException if cart does not exist', async () => {
      mockCartRepository.findByUser.mockResolvedValue(null);

      await expect(service.removeFromCart(mockUserId, 'item1')).rejects.toThrow(
        new NotFoundException('Cart not found'),
      );
    });

    it('should throw NotFoundException if cart item does not exist', async () => {
      mockCartRepository.findByUser.mockResolvedValue({ ...mockCart, items: [] });

      await expect(service.removeFromCart(mockUserId, 'item1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('clearCart', () => {
    it('should clear all items from the cart successfully', async () => {
      mockCartRepository.findOrCreate.mockResolvedValue(mockCart);
      mockCartRepository.findByUser.mockResolvedValue(emptyCart);
      mockCartRepository.deleteAllCartItems.mockResolvedValue(undefined);

      const result = await service.clearCart(mockUserId);

      expect(cartRepository.deleteAllCartItems).toHaveBeenCalledWith('cart1');
      expect(result).toEqual(emptyCart);
    });

    it('gives a user who never had a cart an empty one (UAT-035)', async () => {
      mockCartRepository.findOrCreate.mockResolvedValue({ ...emptyCart, id: 'cart-new' });
      mockCartRepository.findByUser.mockResolvedValue({ ...emptyCart, id: 'cart-new' });

      const result = await service.clearCart(mockUserId);

      expect(cartRepository.findOrCreate).toHaveBeenCalledWith(mockUserId);
      expect(result.items).toEqual([]);
    });
  });

  describe('mergeGuestCart (UAT-034)', () => {
    const guestToken = `gct_${'a'.repeat(43)}`;
    const guestLine = (variantId: string, quantity: number) => ({
      ...mockCartItem,
      cartId: 'guest',
      variantId,
      quantity,
    });

    beforeEach(() => {
      mockCartRepository.findOrCreate.mockResolvedValue(emptyCart);
    });

    it('adds every guest line to the account cart on top of what is there', async () => {
      mockCartRepository.claimGuest.mockResolvedValue([guestLine('var1', 3)]);
      mockCartRepository.findVariant.mockResolvedValue(mockVariant);
      mockCartRepository.findCartItem.mockResolvedValue({ id: 'item1', quantity: 2 });

      const merge = await service.mergeGuestCart(mockUserId, guestToken);

      expect(merge).toEqual({
        cartFound: true,
        lines: [{ variantId: 'var1', requestedQuantity: 3, addedQuantity: 3, reason: null }],
      });
      expect(cartRepository.upsertCartItem).toHaveBeenCalledWith('item1', 'cart1', mockVariant, mockVariant.price, 5);
    });

    it('adds a line only up to the stock and leaves out one no longer on sale', async () => {
      mockCartRepository.claimGuest.mockResolvedValue([guestLine('var1', 5), guestLine('var2', 1)]);
      mockCartRepository.findVariant
        .mockResolvedValueOnce({ ...mockVariant, stockLevels: [{ onHand: 4, reserved: 0, locationId: 'loc_main' }] })
        .mockResolvedValueOnce({ ...mockVariant, id: 'var2', isActive: false });
      mockCartRepository.findCartItem.mockResolvedValue(null);

      const merge = await service.mergeGuestCart(mockUserId, guestToken);

      expect(merge.lines).toEqual([
        { variantId: 'var1', requestedQuantity: 5, addedQuantity: 4, reason: 'Only 4 in stock' },
        { variantId: 'var2', requestedQuantity: 1, addedQuantity: 0, reason: '"T-Shirt" (TSHIRT-M) is no longer sold' },
      ]);
      expect(cartRepository.upsertCartItem).toHaveBeenCalledTimes(1);
    });

    it('reports a token that names no live guest cart without touching the account cart', async () => {
      mockCartRepository.claimGuest.mockResolvedValue(null);

      await expect(service.mergeGuestCart(mockUserId, guestToken)).resolves.toEqual({ cartFound: false, lines: [] });
      await expect(service.mergeGuestCart(mockUserId, 'not-a-token')).resolves.toEqual({ cartFound: false, lines: [] });
      expect(cartRepository.claimGuest).toHaveBeenCalledTimes(1);
      expect(cartRepository.findOrCreate).not.toHaveBeenCalled();
    });
  });
});
