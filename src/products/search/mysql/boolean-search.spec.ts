import { booleanSearch } from './boolean-search';

const query = (text: string) => booleanSearch([text]).query;

describe('booleanSearch', () => {
  it.each<[string, string]>([
    ['samsung galaxy', '+samsung +galaxy'],
    ['galaxy -case', '+galaxy -case'],
    ['gari OR shito', '+(gari shito)'],
    ['gari or shito OR kenkey', '+(gari shito kenkey)'],
    ['"rock & roll" shoes', '+"rock roll" +shoes'],
    ['-"phone case" galaxy', '-"phone case" +galaxy'],
    ["men's shoes", '+"men s" +shoes'],
    ['tie-breaker', '+"tie breaker"'],
    ['"unclosed phrase', '+"unclosed phrase"'],
    ['"one"', '+one'],
    ['Kenkɛ ŋkatenkwan', '+Kenkɛ +ŋkatenkwan'],
  ])('reads %p as %p', (text, expected) => {
    expect(query(text)).toBe(expected);
  });

  it('never lets an operator the user typed through: only words, quotes, +, -, ( and ) of its own', () => {
    for (const text of ["shoes' : & | ! ( ) < > ~ * @ + -", '+a* <b >c ~d (e) @2', '"a" "" ""b', 'x"y"z']) {
      const built = query(text);
      expect(built).not.toMatch(/[*@~<>|&!:']/);
      expect(built?.replace(/[+\-()" ]/g, '')).toMatch(/^[\p{L}\p{N}]*$/u);
    }
    expect(query("shoes' : & | ! ( ) < *")).toBe('+shoes');
    expect(query('+a* <b >c ~d')).toBe('+a +b +c +d');
  });

  it('keeps OR at either end, or next to an exclusion, out of the query', () => {
    expect(query('OR gari OR')).toBe('+gari');
    expect(query('gari OR OR shito')).toBe('+(gari shito)');
    expect(query('gari OR -shito')).toBe('+gari -shito');
    expect(query('-gari OR shito')).toBe('-gari +shito');
  });

  it('keeps short words and stopwords required, so InnoDB finds nothing and names are tried instead', () => {
    expect(query('tv stand')).toBe('+tv +stand');
    expect(query('the scarf')).toBe('+the +scarf');
  });

  it('names nothing to look for in a lone OR', () => {
    expect(booleanSearch(['or'])).toEqual({ query: null, excludesOnly: false, words: [] });
  });

  it('turns a text that only excludes into the words to exclude', () => {
    expect(booleanSearch(['-case -"phone cover"'])).toEqual({
      query: 'case "phone cover"',
      excludesOnly: true,
      words: [],
    });
  });

  it('matches any synonym variant, each as an optional group', () => {
    const search = booleanSearch(['phone case', 'mobile case', 'handset case']);
    expect(search.query).toBe('(+phone +case) (+mobile +case) (+handset +case)');
    expect(search.words).toEqual(['phone', 'case', 'mobile', 'handset']);
  });

  it('ranks by the wanted words: lower case, two characters or more, no exclusions, at most eight', () => {
    expect(booleanSearch(["Men's SHOES -case"]).words).toEqual(['men', 'shoes']);
    expect(booleanSearch(['one two three four five six seven eight nine']).words).toHaveLength(8);
  });
});
