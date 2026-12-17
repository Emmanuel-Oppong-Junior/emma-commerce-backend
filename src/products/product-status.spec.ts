import { ProductStatus } from '../generated/prisma/client';
import { initialProductStatusRefusal, productStatusRefusal, publishedAtAfter } from './product-status';

const { DRAFT, PUBLISHED, ARCHIVED } = ProductStatus;

describe('productStatusRefusal', () => {
  it.each([
    [DRAFT, PUBLISHED],
    [DRAFT, ARCHIVED],
    [PUBLISHED, DRAFT],
    [PUBLISHED, ARCHIVED],
    [ARCHIVED, DRAFT],
  ])('allows %s -> %s', (from, to) => {
    expect(productStatusRefusal(from, to)).toBeNull();
  });

  it('refuses publishing an archived product directly: it comes back as a draft first', () => {
    expect(productStatusRefusal(ARCHIVED, PUBLISHED)).toBe(
      'A product cannot move from ARCHIVED to PUBLISHED; from ARCHIVED it can become DRAFT',
    );
  });

  it.each([DRAFT, PUBLISHED, ARCHIVED])('refuses staying %s', (status) => {
    expect(productStatusRefusal(status, status)).toBe(`The product is already ${status}`);
  });
});

describe('initialProductStatusRefusal', () => {
  it('allows a new product as a draft or published', () => {
    expect(initialProductStatusRefusal(DRAFT)).toBeNull();
    expect(initialProductStatusRefusal(PUBLISHED)).toBeNull();
  });

  it('refuses a new archived product', () => {
    expect(initialProductStatusRefusal(ARCHIVED)).toBe('A new product starts as DRAFT or PUBLISHED, not ARCHIVED');
  });
});

describe('publishedAtAfter', () => {
  const now = new Date('2026-12-16T10:00:00Z');
  const earlier = new Date('2026-01-01T00:00:00Z');

  it('stamps the first publication', () => {
    expect(publishedAtAfter(PUBLISHED, null, now)).toEqual(now);
  });

  it('keeps the first publication time on a later publish', () => {
    expect(publishedAtAfter(PUBLISHED, earlier, now)).toBe(earlier);
  });

  it('keeps it when the product leaves the shop, and leaves a never-published product unstamped', () => {
    expect(publishedAtAfter(ARCHIVED, earlier, now)).toBe(earlier);
    expect(publishedAtAfter(DRAFT, null, now)).toBeNull();
    expect(publishedAtAfter(ARCHIVED, null, now)).toBeNull();
  });
});
