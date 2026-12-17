/**
 * The quantity of a variant in the account cart after a guest line of `wanted` units is merged into `existing`: as
 * many as the stock allows, never fewer than the account cart already holds.
 */
export function mergedQuantity(existing: number, wanted: number, available: number): number {
  return Math.max(existing, Math.min(existing + wanted, available));
}
