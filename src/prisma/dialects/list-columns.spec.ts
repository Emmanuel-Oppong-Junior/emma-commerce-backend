import { stringList } from './list-columns';

describe('stringList', () => {
  it('reads a PostgreSQL array or a MySQL JSON array of strings', () => {
    const stored = ['order.view', 'order.fulfil'];
    expect(stringList(stored, 'StaffRole.permissions')).toBe(stored);
    expect(stringList([], 'StaffRole.permissions')).toEqual([]);
  });

  it('reads a MySQL list never written (null) as empty', () => {
    expect(stringList(null, 'Product.images')).toEqual([]);
  });

  it.each([[{ 0: 'a' }], ['a,b'], [42], [['a', 3]], [[null]]])('refuses %j, naming the column', (value) => {
    expect(() => stringList(value, 'ImportRow.errors')).toThrow('ImportRow.errors is not a list of strings');
  });
});
