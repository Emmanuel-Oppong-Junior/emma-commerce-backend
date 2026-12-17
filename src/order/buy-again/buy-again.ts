/** A line of a past order to put back in the cart. */
export interface ReorderLine {
  variantId: string;
  productName: string;
  sku: string | null;
  quantity: number;
}

/**
 * One line per variant with the units the order bought of it (a line split by a flash sale, or a variant ordered on
 * two lines, becomes one), in the order the variants first appear.
 */
export function reorderLines(items: readonly ReorderLine[]): ReorderLine[] {
  const byVariant = new Map<string, ReorderLine>();
  for (const item of items) {
    const known = byVariant.get(item.variantId);
    byVariant.set(item.variantId, known ? { ...known, quantity: known.quantity + item.quantity } : { ...item });
  }
  return [...byVariant.values()];
}
