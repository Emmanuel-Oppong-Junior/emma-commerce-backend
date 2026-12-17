import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestApp } from '../helpers/app.helper';
import { ghs, gqlRequest } from '../helpers/graphql.helper';
import { resetDb, seedMinimal, setStock } from '../helpers/db.helper';
import { signInUser } from '../helpers/auth.helper';
import { createPromotion } from '../helpers/promotion.helper';

describe('Cart (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userToken: string;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    await resetDb(prisma);
    await seedMinimal(prisma);
    userToken = await signInUser(app);
  });

  afterAll(() => app.close());

  // ─── cart (empty on first access) ────────────────────────────────────────────

  describe('cart', () => {
    it('returns null before any cart interaction', async () => {
      // Arrange
      const query = `
        query {
          cart {
            id
            items {
              id
            }
          }
        }
      `;

      // Act
      const res = await gqlRequest(app, query, undefined, userToken).expect(200);

      // Assert
      expect(res.body.errors).toBeUndefined();
      expect(res.body.data.cart).toBeNull();
    });
  });

  // ─── addToCart ────────────────────────────────────────────────────────────────

  describe('addToCart', () => {
    it('adds a product to the cart and returns the updated cart', async () => {
      // Arrange
      const mutation = `
        mutation {
          addToCart(input: { variantId: "seed_var1", quantity: 2 }) {
            id
            items {
              id
              productId
              quantity
            }
          }
        }
      `;

      // Act
      const res = await gqlRequest(app, mutation, undefined, userToken).expect(200);

      // Assert
      expect(res.body.errors).toBeUndefined();
      const items = res.body.data.addToCart.items;
      expect(items.length).toBeGreaterThanOrEqual(1);
      const addedItem = items.find((i: { productId: string }) => i.productId === 'seed_prod1');
      expect(addedItem).toBeDefined();
      expect(addedItem.quantity).toBe(2);
    });

    it('fails when the variant does not exist', async () => {
      // Arrange
      const mutation = `
        mutation {
          addToCart(input: { variantId: "nonexistent-variant", quantity: 1 }) {
            id
          }
        }
      `;

      // Act
      const res = await gqlRequest(app, mutation, undefined, userToken).expect(200);

      // Assert
      expect(res.body.errors).toBeDefined();
      expect(res.body.errors[0].message).toMatch(/not found/i);
    });

    it('fails when the requested quantity exceeds available stock', async () => {
      // Arrange — set the variant's stock to 1 so requesting 999 fails
      await setStock(prisma, 'seed_var2', 1);

      const mutation = `
        mutation {
          addToCart(input: { variantId: "seed_var2", quantity: 999 }) {
            id
          }
        }
      `;

      // Act
      const res = await gqlRequest(app, mutation, undefined, userToken).expect(200);

      // Assert
      expect(res.body.errors).toBeDefined();
      expect(res.body.errors[0].message).toMatch(/stock|quantity/i);

      // Restore stock to avoid affecting downstream tests
      await setStock(prisma, 'seed_var2', 100);
    });
  });

  // ─── cart (after items are present) ──────────────────────────────────────────

  describe('cart (with items)', () => {
    it('returns the cart with existing items', async () => {
      // Arrange — seed_prod1 was added in the addToCart test above
      const query = `
        query {
          cart {
            id
            items {
              id
              productId
              quantity
            }
          }
        }
      `;

      // Act
      const res = await gqlRequest(app, query, undefined, userToken).expect(200);

      // Assert
      expect(res.body.errors).toBeUndefined();
      expect(res.body.data.cart).not.toBeNull();
      expect(res.body.data.cart.items.length).toBeGreaterThanOrEqual(1);
    });
  });

  // ─── updateCartItem ───────────────────────────────────────────────────────────

  describe('updateCartItem', () => {
    it('updates the quantity of an existing cart item', async () => {
      // Arrange — retrieve the cart item ID from the current cart
      const cartQuery = `query { cart { items { id productId quantity } } }`;
      const cartRes = await gqlRequest(app, cartQuery, undefined, userToken).expect(200);
      const item = cartRes.body.data.cart.items.find((i: { productId: string }) => i.productId === 'seed_prod1');
      const cartItemId = item.id;

      const mutation = `
        mutation {
          updateCartItem(input: { cartItemId: "${cartItemId}", quantity: 5 }) {
            id
            items {
              id
              quantity
            }
          }
        }
      `;

      // Act
      const res = await gqlRequest(app, mutation, undefined, userToken).expect(200);

      // Assert
      expect(res.body.errors).toBeUndefined();
      const updated = res.body.data.updateCartItem.items.find((i: { id: string }) => i.id === cartItemId);
      expect(updated.quantity).toBe(5);
    });
  });

  // ─── removeFromCart ───────────────────────────────────────────────────────────

  describe('removeFromCart', () => {
    it('removes the specified item from the cart', async () => {
      // Arrange — insert seed_prod2 directly via Prisma so the test focuses only on
      // removeFromCart and is not affected by any addToCart mutation side-effects.
      const cart = await prisma.cart.findUnique({ where: { userId: 'seed_user' } });
      expect(cart).not.toBeNull();
      const inserted = await prisma.cartItem.create({
        data: { cartId: cart!.id, productId: 'seed_prod2', variantId: 'seed_var2', quantity: 1 },
      });

      const mutation = `
        mutation {
          removeFromCart(cartItemId: "${inserted.id}") {
            id
            items {
              id
              productId
            }
          }
        }
      `;

      // Act
      const res = await gqlRequest(app, mutation, undefined, userToken).expect(200);

      // Assert
      expect(res.body.errors).toBeUndefined();
      const remainingIds = res.body.data.removeFromCart.items.map((i: { id: string }) => i.id);
      expect(remainingIds).not.toContain(inserted.id);
    });
  });

  // ─── checkoutQuote (replaces cartWithDiscount) ──────────────────────────────

  describe('checkoutQuote', () => {
    it('returns the cart with discount prices applied to eligible items', async () => {
      // Arrange — create an active 10 % discount and link it to seed_prod1, and a pickup point to quote for
      await createPromotion(prisma, {
        name: 'Test 10% Off',
        type: 'PERCENT',
        value: 10,
        startsAt: new Date('2020-01-01'),
        endsAt: new Date('2099-12-31'),
        targetIds: ['seed_prod1'],
      });
      await prisma.pickupLocation.create({
        data: {
          id: 'cart_pickup',
          name: 'Osu',
          address: '1 Oxford St',
          city: 'Accra',
          region: 'GREATER_ACCRA',
          country: 'Ghana',
        },
      });

      // seed_prod1 is already in the cart from the tests above
      const query = `
        query {
          checkoutQuote(input: { fulfillmentType: PICKUP, pickupLocationId: "cart_pickup" }) {
            lines {
              cartItemId
              productId
              unitListPrice { amount currency }
              unitDiscount { amount currency }
            }
            discountTotal { amount currency }
            grandTotal { amount currency }
          }
        }
      `;

      // Act
      const res = await gqlRequest(app, query, undefined, userToken).expect(200);

      // Assert
      expect(res.body.errors).toBeUndefined();
      const quote = res.body.data.checkoutQuote;
      const discountedLine = quote.lines.find((l: { productId: string }) => l.productId === 'seed_prod1');
      expect(discountedLine).toBeDefined();
      // 10% off 999.99 is 100.00 (99.999 rounded half-up), so the unit price drops to 899.99
      expect(discountedLine.unitListPrice).toEqual(ghs('999.99'));
      expect(discountedLine.unitDiscount).toEqual(ghs('100.00'));
    });
  });

  describe('Cart.summary (P10-O.4)', () => {
    it('prices the cart before delivery with the promotions named, as the checkout quote does', async () => {
      await createPromotion(prisma, { name: 'Five off the cart', scope: 'CART', type: 'AMOUNT_OFF', value: 5 });
      const adjustment = `type sourceId promotionName amount { amount }`;
      const totals = `subtotal { amount } discountTotal { amount } taxTotal { amount }`;

      const res = await gqlRequest(
        app,
        `query {
          cart { summary {
            ${totals} total { amount } unpricedItems { cartItemId reason }
            lines { cartItemId productId lineTotal { amount } adjustments { ${adjustment} } }
            adjustments { ${adjustment} allocations { cartItemId amount { amount } } }
          } }
          checkoutQuote(input: { fulfillmentType: PICKUP, pickupLocationId: "cart_pickup" }) {
            ${totals} lines { productId adjustments { ${adjustment} } } adjustments { ${adjustment} }
          }
        }`,
        undefined,
        userToken,
      ).expect(200);

      expect(res.body.errors).toBeUndefined();
      const { summary } = res.body.data.cart;
      const quote = res.body.data.checkoutQuote;
      const line = summary.lines.find((l: { productId: string }) => l.productId === 'seed_prod1');
      expect(line.adjustments.map((a: { promotionName: string }) => a.promotionName)).toEqual(['Test 10% Off']);
      expect(summary.adjustments).toEqual([expect.objectContaining({ promotionName: 'Five off the cart' })]);
      expect(summary.adjustments[0].amount).toEqual({ amount: '-5.00' });
      expect(summary.unpricedItems).toEqual([]);
      expect([summary.subtotal, summary.discountTotal, summary.taxTotal]).toEqual([
        quote.subtotal,
        quote.discountTotal,
        quote.taxTotal,
      ]);
      expect(quote.adjustments).toEqual([
        expect.objectContaining({ promotionName: 'Five off the cart', amount: { amount: '-5.00' } }),
      ]);
      const quoted = quote.lines.find((l: { productId: string }) => l.productId === 'seed_prod1');
      expect(quoted.adjustments).toEqual(line.adjustments);
      await prisma.promotion.deleteMany({ where: { name: 'Five off the cart' } });
    });
  });

  // ─── clearCart ────────────────────────────────────────────────────────────────

  describe('clearCart', () => {
    it('empties the cart and returns an empty items list', async () => {
      // Arrange — cart has items from tests above
      const mutation = `
        mutation {
          clearCart {
            id
            items {
              id
            }
          }
        }
      `;

      // Act
      const res = await gqlRequest(app, mutation, undefined, userToken).expect(200);

      // Assert
      expect(res.body.errors).toBeUndefined();
      expect(res.body.data.clearCart.items).toHaveLength(0);
    });
  });
});
