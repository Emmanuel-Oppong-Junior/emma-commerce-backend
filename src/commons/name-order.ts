const collator = new Intl.Collator('en', { sensitivity: 'base' });

/**
 * Alphabetical order ignoring case and accents, then by id. The databases cannot give it everywhere: MySQL's name
 * columns compare bytes (utf8mb4_bin), so "itel" would follow "Xiaomi" (UAT-136).
 */
export function byName(a: { name: string | null; id: string }, b: { name: string | null; id: string }): number {
  return collator.compare(a.name ?? '', b.name ?? '') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
