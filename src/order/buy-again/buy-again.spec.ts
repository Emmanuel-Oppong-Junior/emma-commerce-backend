import { reorderLines } from './buy-again';

describe('reorderLines', () => {
  it('adds up the units of each variant across its lines, keeping the first line order', () => {
    const line = (variantId: string, quantity: number) => ({ variantId, productName: variantId, sku: null, quantity });

    expect(reorderLines([line('cable', 2), line('phone', 1), line('cable', 1)])).toEqual([
      line('cable', 3),
      line('phone', 1),
    ]);
  });
});
