import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUILD_DIALECT } from './build-dialect';
import { dialectOfUrl } from './database-dialect';

describe('dialectOfUrl', () => {
  it.each([
    ['postgresql://shop:secret@db:5432/shop', 'postgresql'],
    ['postgres://shop@db/shop', 'postgresql'],
    ['mysql://shop:secret@localhost:3306/shop', 'mysql'],
    ['MariaDB://shop@localhost/shop', 'mysql'],
  ])('reads %s as %s', (url, dialect) => {
    expect(dialectOfUrl(url)).toBe(dialect);
  });

  it('refuses another scheme, naming the scheme but not the URL', () => {
    expect(() => dialectOfUrl('sqlserver://sa:hunter2@db/shop')).toThrow(
      /^DATABASE_URL must start with postgresql:\/\/, postgres:\/\/, mysql:\/\/, mariadb:\/\/; got sqlserver:\/\/$/,
    );
    expect(() => dialectOfUrl('sa:hunter2@db/shop')).toThrow(/; got no scheme$/);
  });
});

describe('BUILD_DIALECT', () => {
  it("is the provider the generated client was built for (Prisma's own record of it)", () => {
    const generated = readFileSync(join(__dirname, '../../generated/prisma/internal/class.ts'), 'utf8');
    expect(BUILD_DIALECT).toBe(/"activeProvider": "(\w+)"/.exec(generated)?.[1]);
  });
});
