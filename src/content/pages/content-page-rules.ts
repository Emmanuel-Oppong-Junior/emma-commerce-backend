import { internalPathProblem, normalisePath } from '../links';
import { richTextProblem } from '../homepage/section-config';

// Content pages (P10-K.6): terms, privacy, returns, delivery, FAQ, about. Pure.

/** Policy pages run long; the homepage RICH_TEXT limit (5000) is for a section, not a page. */
export const MAX_PAGE_BODY_LENGTH = 50_000;
export const MAX_PAGE_TITLE_LENGTH = 200;

/** The stored path of a page (no trailing "/"), or why it cannot be one: an internal path without query or fragment. */
export function contentPagePath(path: string): { path: string; problem?: undefined } | { problem: string } {
  const problem = internalPathProblem(path, false);
  if (problem) return { problem };
  const normalised = normalisePath(path);
  return normalised === '/' ? { problem: 'A content page cannot be the storefront root "/"' } : { path: normalised };
}

/** Why the body is not acceptable page markdown, or null: the RICH_TEXT rules with a page's length. */
export function contentPageBodyProblem(body: string): string | null {
  if (!body) return 'A content page needs a body';
  return richTextProblem(body, MAX_PAGE_BODY_LENGTH);
}
