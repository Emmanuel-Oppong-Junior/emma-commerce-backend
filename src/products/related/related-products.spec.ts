import { MAX_RELATED_PRODUCTS, relatedProductsProblem } from './related-products';

describe('relatedProductsProblem', () => {
  it('accepts distinct other products, or none', () => {
    expect(relatedProductsProblem('p1', ['p2', 'p3'])).toBeNull();
    expect(relatedProductsProblem('p1', [])).toBeNull();
  });

  it('refuses the product itself, repeats and more than the limit', () => {
    expect(relatedProductsProblem('p1', ['p2', 'p1'])).toBe('A product cannot be related to itself');
    expect(relatedProductsProblem('p1', ['p2', 'p2'])).toBe('Name each related product once');
    const many = Array.from({ length: MAX_RELATED_PRODUCTS + 1 }, (_, i) => `p${i + 2}`);
    expect(relatedProductsProblem('p1', many)).toMatch(/at most 20/);
  });
});
