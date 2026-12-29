import { SlugEntityType } from '../generated/prisma/client';

/** The longest slug a name gives; "-2", "-3"... come on top of it (the column holds 100). */
export const SLUG_BASE_MAX_LENGTH = 80;

/** The slug of a name with no letter or digit left (e.g. a non-Latin script), per kind, as the slug triggers pass it. */
export const SLUG_FALLBACKS: Readonly<Record<SlugEntityType, string>> = {
  PRODUCT: 'product',
  CATEGORY: 'category',
  SUB_CATEGORY: 'subcategory',
  BRAND: 'brand',
  COLLECTION: 'collection',
};

const COMBINING_MARKS = /[\u0300-\u036f]/g;
const APOSTROPHES = /['\u2019]/g;
const SPELLED_OUT: Readonly<Record<string, string>> = {
  ø: 'o',
  đ: 'd',
  ł: 'l',
  ð: 'd',
  ı: 'i',
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  þ: 'th',
};
const SPELLED_OUT_LETTERS = new RegExp(`[${Object.keys(SPELLED_OUT).join('')}]`, 'g');

/**
 * The slug a name gives, step for step as the PostgreSQL function seo_slug_base (migration 20261217100000_content_seo):
 * "&" read as "and", accents dropped (NFKD), lower case, apostrophes dropped, a few letters spelled out, every other
 * run of characters outside a-z and 0-9 a hyphen, at most 80 characters, no hyphen at either end; `fallback` when
 * nothing is left.
 */
export function slugBase(name: string, fallback: string): string {
  const spelled = name
    .replace(/&/g, ' and ')
    .normalize('NFKD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .replace(APOSTROPHES, '')
    .replace(SPELLED_OUT_LETTERS, (letter) => SPELLED_OUT[letter]);
  const hyphenated = trimHyphens(spelled.replace(/[^a-z0-9]+/g, '-'));
  return trimHyphens(hyphenated.slice(0, SLUG_BASE_MAX_LENGTH)) || fallback;
}

/** The candidates for a base, in the order they are tried: base, base-2, base-3, ... */
export function slugCandidate(base: string, attempt: number): string {
  return attempt === 1 ? base : `${base}-${attempt}`;
}

function trimHyphens(text: string): string {
  return text.replace(/^-+|-+$/g, '');
}
