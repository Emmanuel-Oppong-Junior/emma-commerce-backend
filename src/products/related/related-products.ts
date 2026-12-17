export const MAX_RELATED_PRODUCTS = 20;
export const DEFAULT_RELATED_SHOWN = 12;

/** Why a list of related products cannot be stored for `productId`, or null when it can. */
export function relatedProductsProblem(productId: string, relatedProductIds: readonly string[]): string | null {
  if (relatedProductIds.length > MAX_RELATED_PRODUCTS) {
    return `A product links at most ${MAX_RELATED_PRODUCTS} products per kind, got ${relatedProductIds.length}`;
  }
  if (new Set(relatedProductIds).size !== relatedProductIds.length) return 'Name each related product once';
  if (relatedProductIds.includes(productId)) return 'A product cannot be related to itself';
  return null;
}
