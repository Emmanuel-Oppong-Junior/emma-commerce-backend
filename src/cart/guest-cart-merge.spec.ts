import { mergedQuantity } from './guest-cart-merge';

describe('mergedQuantity', () => {
  it('adds the guest units when the stock allows', () => {
    expect(mergedQuantity(1, 2, 10)).toBe(3);
    expect(mergedQuantity(0, 2, 2)).toBe(2);
  });

  it('caps the sum at the stock', () => {
    expect(mergedQuantity(1, 5, 4)).toBe(4);
  });

  it('never takes units out of the account cart', () => {
    expect(mergedQuantity(3, 2, 1)).toBe(3);
    expect(mergedQuantity(0, 2, 0)).toBe(0);
  });
});
