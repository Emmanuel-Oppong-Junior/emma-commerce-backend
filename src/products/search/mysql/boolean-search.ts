// The search text as an InnoDB boolean-mode full-text query (ADR-0018 §8), read with the web-search syntax that
// websearch_to_tsquery reads on PostgreSQL: every word required, "quoted phrases" in order, OR between alternatives,
// -word excluded. Pure. The query is rebuilt from the words alone (letters and digits), so nothing the user types
// becomes a boolean-mode operator, and it is always bound as a parameter.

const WORD = /[\p{L}\p{N}]+/gu;
// An optional minus, then a "quoted phrase" (the closing quote may be missing) or a run of anything but spaces and quotes.
const TOKEN = /(-?)(?:"([^"]*)"?|([^\s"]+))/gu;
const OR = /^or$/i;
const MAX_RANKING_WORDS = 8;

/**
 * A word, or words that must follow each other: a quoted phrase, or a word with punctuation inside ("men's", "e-mail"),
 * which InnoDB indexes as separate words, as PostgreSQL does.
 */
interface Term {
  words: string[];
  negated: boolean;
}

/** Alternatives joined by OR; a text matches when each of its groups has a matching term. */
type Group = Term[];

export interface BooleanSearch {
  /** The boolean-mode query; null when the text names nothing to look for (a lone "or"). */
  query: string | null;
  /** The text only excludes words (-case): the products that contain none of them match. */
  excludesOnly: boolean;
  /** Words (two characters or more, lower case, at most eight) a matching product should contain: for ranking. */
  words: string[];
}

/**
 * Terms of the text, as websearch_to_tsquery groups them. A negated term stands alone: "a OR -b" excludes b instead of
 * PostgreSQL's "a or not b".
 */
function parse(text: string): Group[] {
  const groups: Group[] = [];
  let joinNext = false;
  for (const [, minus, phrase, chunk] of text.matchAll(TOKEN)) {
    if (!minus && chunk !== undefined && OR.test(chunk)) {
      joinNext = groups.length > 0;
      continue;
    }
    const words = (phrase ?? chunk).match(WORD);
    if (!words) continue;
    const term: Term = { words, negated: minus === '-' };
    const last = groups[groups.length - 1];
    if (joinNext && !term.negated && !last[0].negated) last.push(term);
    else groups.push([term]);
    joinNext = false;
  }
  return groups;
}

const rendered = (term: Term) => (term.words.length === 1 ? term.words[0] : `"${term.words.join(' ')}"`);

function groupQuery(group: Group): string {
  if (group.length > 1) return `+(${group.map(rendered).join(' ')})`;
  return `${group[0].negated ? '-' : '+'}${rendered(group[0])}`;
}

const isPositive = (group: Group) => !group[0].negated;

/**
 * The texts (the search text first, then its synonym variants) as one query matching any of them. Words InnoDB does
 * not index (shorter than innodb_ft_min_token_size, stopwords) stay required, so such a text finds nothing in full text
 * and the search falls back to names.
 */
export function booleanSearch(texts: readonly string[]): BooleanSearch {
  const [original, ...variants] = texts.map(parse);
  if (!original.length) return { query: null, excludesOnly: false, words: [] };
  if (!original.some(isPositive)) {
    return { query: original.map((group) => rendered(group[0])).join(' '), excludesOnly: true, words: [] };
  }
  const queries = [original, ...variants].map((groups) => groups.map(groupQuery).join(' '));
  const words = [original, ...variants]
    .flatMap((groups) => groups.filter(isPositive).flat())
    .flatMap((term) => term.words.map((word) => word.toLowerCase()))
    .filter((word) => word.length >= 2);
  return {
    query: queries.length === 1 ? queries[0] : queries.map((query) => `(${query})`).join(' '),
    excludesOnly: false,
    words: [...new Set(words)].slice(0, MAX_RANKING_WORDS),
  };
}
