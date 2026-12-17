import { ProductStatus } from '../generated/prisma/client';

const S = ProductStatus;

/**
 * The product machine (P10-C.2): the one state that decides whether customers see a product. Only PUBLISHED is on
 * the shop. A draft is published or archived; a published product goes back to draft (off the shop for edits) or is
 * archived; an archived product comes back only as a draft, so it is checked before it is published again.
 */
const TRANSITIONS: Record<ProductStatus, ProductStatus[]> = {
  DRAFT: [S.PUBLISHED, S.ARCHIVED],
  PUBLISHED: [S.DRAFT, S.ARCHIVED],
  ARCHIVED: [S.DRAFT],
};

/** The statuses a product may be created in: an archived product is never new. */
export const INITIAL_PRODUCT_STATUSES: ProductStatus[] = [S.DRAFT, S.PUBLISHED];

/** Why the product cannot move from `from` to `to`, or null if it can. */
export function productStatusRefusal(from: ProductStatus, to: ProductStatus): string | null {
  if (from === to) return `The product is already ${to}`;
  if (!TRANSITIONS[from].includes(to)) {
    return `A product cannot move from ${from} to ${to}; from ${from} it can become ${TRANSITIONS[from].join(' or ')}`;
  }
  return null;
}

/** Why a new product cannot start in this status, or null if it can. */
export function initialProductStatusRefusal(status: ProductStatus): string | null {
  return INITIAL_PRODUCT_STATUSES.includes(status)
    ? null
    : `A new product starts as ${INITIAL_PRODUCT_STATUSES.join(' or ')}, not ${status}`;
}

/** `publishedAt` after a move to `to`: stamped the first time the product is published, kept afterwards. */
export function publishedAtAfter(to: ProductStatus, publishedAt: Date | null, now: Date): Date | null {
  return publishedAt ?? (to === S.PUBLISHED ? now : null);
}
