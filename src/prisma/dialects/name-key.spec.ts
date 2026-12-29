import { Prisma } from '../../generated/prisma/client';
import { nameKey } from './name-key';

describe('nameKey', () => {
  it("collapses every whitespace run on PostgreSQL with regexp_replace's g flag", () => {
    expect(nameKey(Prisma.raw('name'), 'postgresql').sql).toBe(
      "lower(btrim(regexp_replace(name, '[[:space:]]+', ' ', 'g')))",
    );
  });

  it('collapses every whitespace run on MySQL, whose REGEXP_REPLACE replaces them all', () => {
    expect(nameKey(Prisma.raw('l."name"'), 'mysql').sql).toBe(
      "LOWER(TRIM(REGEXP_REPLACE(l.\"name\", '[[:space:]]+', ' ')))",
    );
  });
});
