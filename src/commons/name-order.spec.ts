import { byName } from './name-order';

describe('byName', () => {
  it('orders names alphabetically ignoring case, as the storefront shows them', () => {
    const names = ['Xiaomi Redmi Note 13', 'itel A70', 'JBL Flip 6', 'HP 24MH', 'Infinix Hot 40i'];
    const sorted = names.map((name, i) => ({ id: `id${i}`, name })).sort(byName);
    expect(sorted.map((row) => row.name)).toEqual([
      'HP 24MH',
      'Infinix Hot 40i',
      'itel A70',
      'JBL Flip 6',
      'Xiaomi Redmi Note 13',
    ]);
  });

  it('breaks ties between names equal ignoring case and accents by id', () => {
    const rows = [
      { id: 'b', name: 'Cafe' },
      { id: 'a', name: 'café' },
      { id: 'c', name: 'CAFE' },
    ];
    expect(rows.sort(byName).map((row) => row.id)).toEqual(['a', 'b', 'c']);
  });

  it('puts rows without a name first', () => {
    const rows = [
      { id: 'a', name: 'Ama' },
      { id: 'b', name: null },
    ];
    expect(rows.sort(byName).map((row) => row.id)).toEqual(['b', 'a']);
  });
});
