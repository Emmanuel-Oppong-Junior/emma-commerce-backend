import { Decimal } from '@prisma/client/runtime/client';
import { OrderAdjustmentType } from '../generated/prisma/client';
import { Quote, QuoteAdjustment } from '../pricing/price';
import { withPromotionNames } from './promotion-names';

const adjustment = (sourceId: string): QuoteAdjustment => ({
  type: OrderAdjustmentType.DISCOUNT,
  sourceId,
  code: null,
  amount: new Decimal(-5),
});

describe('withPromotionNames', () => {
  it('names line, cart and shipping adjustments after their promotion and leaves amounts and the hash alone', () => {
    const quote = {
      quoteHash: 'h',
      lines: [{ variantId: 'v1', adjustments: [adjustment('bxgy')] }],
      adjustments: [{ ...adjustment('cart10'), allocations: [new Decimal(-5)] }],
      shippingAdjustments: [adjustment('gone')],
    } as unknown as Quote;
    const names = new Map([
      ['bxgy', 'Buy 2 cables, get 1 free'],
      ['cart10', 'Black Friday'],
    ]);

    const named = withPromotionNames(names, quote);

    expect(named.lines[0].adjustments[0]).toEqual({ ...adjustment('bxgy'), promotionName: 'Buy 2 cables, get 1 free' });
    expect(named.adjustments[0]).toMatchObject({ promotionName: 'Black Friday', allocations: [new Decimal(-5)] });
    expect(named.shippingAdjustments[0].promotionName).toBeNull();
    expect(named.quoteHash).toBe('h');
  });
});
