import { nameFilter, phoneNumberFilter } from './user-search';

describe('user search (P11-C.1, UAT-095)', () => {
  it.each(['0240001004', '024 000 1004', '+233240001004', '233240001004', '00233 24-000-1004', '(024) 000.1004'])(
    'compares the Ghana number %p in E.164',
    (typed) => {
      expect(phoneNumberFilter(typed)).toEqual({ phoneNumber: '+233240001004' });
    },
  );

  it('compares any other number as typed without separators', () => {
    expect(phoneNumberFilter('+44 20 7946 0958')).toEqual({ phoneNumber: '+442079460958' });
  });

  it('matches one word anywhere in the name', () => {
    expect(nameFilter(' Appiah ')).toEqual({ name: { contains: 'Appiah', mode: 'insensitive' } });
  });

  it('matches first and last name together, with a middle name between or in any order', () => {
    expect(nameFilter('Nana  Appiah')).toEqual({
      AND: [{ name: { contains: 'Nana', mode: 'insensitive' } }, { name: { contains: 'Appiah', mode: 'insensitive' } }],
    });
  });

  it('treats LIKE wildcards literally', () => {
    expect(nameFilter('a_b 100%')).toEqual({
      AND: [
        { name: { contains: 'a\\_b', mode: 'insensitive' } },
        { name: { contains: '100\\%', mode: 'insensitive' } },
      ],
    });
  });
});
