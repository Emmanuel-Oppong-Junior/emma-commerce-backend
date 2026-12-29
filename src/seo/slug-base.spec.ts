import { SLUG_FALLBACKS, slugBase, slugCandidate } from './slug-base';

// Every expected value is what seo_slug_base (20261217100000_content_seo) returned for the name on the e2e PostgreSQL
// 16 database (en_US.utf8), 2026-12-29: MySQL makes the slugs PostgreSQL's trigger makes.
const FROM_POSTGRESQL: [string, string][] = [
  ['Laptop', 'laptop'],
  ['Crème Brûlée', 'creme-brulee'],
  ['Tom & Jerry', 'tom-and-jerry'],
  ["Tom's Café", 'toms-cafe'],
  ['Rock\u2019n\u2019Roll', 'rocknroll'],
  ['Ærøskøbing Œuvre Straße', 'aeroskobing-oeuvre-strasse'],
  ['Þórr Ðuro Łódź Đorđe', 'thorr-duro-lodz-dorde'],
  ['İstanbul ıspanak DİYARBAKIR', 'istanbul-ispanak-diyarbakir'],
  ['  --Hello,   World!--  ', 'hello-world'],
  ['东京 Tower', 'tower'],
  ['Ｆｕｌｌｗｉｄｔｈ ＡＢＣ １２３', 'fullwidth-abc-123'],
  ['½ price ² ℡', '1-2-price-2-tel'],
  ['A＆B', 'a-b'],
  ['ǅemal', 'dzemal'],
  ['ẞig', 'ssig'],
  ['Ǽ', 'ae'],
  ['Mötley Crüe', 'motley-crue'],
  ['C++ & C#', 'c-and-c'],
  ['Dr. Martens 1460', 'dr-martens-1460'],
  ['Samsung 55" QLED', 'samsung-55-qled'],
  ['Ⅻ', 'xii'],
  ['ﬁne', 'fine'],
  ['😀 Smile', 'smile'],
  ['Ñandú', 'nandu'],
  ['Kelvin \u212A', 'kelvin-k'],
  ["L'Oréal Paris", 'loreal-paris'],
  ['Line1\nLine2\tEnd', 'line1-line2-end'],
  ['Phở Hà Nội', 'pho-ha-noi'],
  ['Đắk Lắk', 'dak-lak'],
  ['Ünïcödé & Àccénts', 'unicode-and-accents'],
  ['ǈubljana', 'ljubljana'],
  ['Æsir & Œdipus', 'aesir-and-oedipus'],
  ["Nobody's Home \u2019Tis", 'nobodys-home-tis'],
  ['São Paulo', 'sao-paulo'],
  ['Hôtel–Café — Bar', 'hotel-cafe-bar'],
  ['100% Cotton', '100-cotton'],
  ['CAPITAL LETTERS', 'capital-letters'],
  ['tabs\t\tand\u00a0nbsp', 'tabs-and-nbsp'],
  ['a'.repeat(100), 'a'.repeat(80)],
  ['x'.repeat(79) + ' yz', 'x'.repeat(79)],
  ['word '.repeat(40), 'word-'.repeat(15) + 'word'],
  ['--' + 'b'.repeat(85), 'b'.repeat(80)],
];

describe('slugBase', () => {
  it.each(FROM_POSTGRESQL)('makes %j the slug %j, like seo_slug_base', (name, slug) => {
    expect(slugBase(name, 'product')).toBe(slug);
  });

  it.each(['', '!!!', "'''", '東京', 'Σίσυφος'])('falls back for %j, which leaves nothing', (name) => {
    expect(slugBase(name, 'product')).toBe('product');
    expect(slugBase(name, SLUG_FALLBACKS.SUB_CATEGORY)).toBe('subcategory');
  });
});

describe('slugCandidate', () => {
  it('tries the base, then base-2, base-3, ...', () => {
    expect([1, 2, 3, 10].map((attempt) => slugCandidate('laptop', attempt))).toEqual([
      'laptop',
      'laptop-2',
      'laptop-3',
      'laptop-10',
    ]);
  });
});
