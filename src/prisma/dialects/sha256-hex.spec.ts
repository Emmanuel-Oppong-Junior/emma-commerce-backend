import { Prisma } from '../../generated/prisma/client';
import { sha256Hex } from './sha256-hex';

const phone = Prisma.sql`o."guestPhone"`;

describe('sha256Hex', () => {
  it("hashes the text's UTF-8 bytes on PostgreSQL", () => {
    expect(sha256Hex(phone, 'postgresql').text).toBe(`encode(sha256(convert_to(o."guestPhone", 'UTF8')), 'hex')`);
  });

  it('uses SHA2 on MySQL', () => {
    expect(sha256Hex(phone, 'mysql').sql).toBe('SHA2(o."guestPhone", 256)');
  });

  it('keeps the parameters of the text', () => {
    expect(sha256Hex(Prisma.sql`${'+233244999888'}`, 'mysql').values).toEqual(['+233244999888']);
  });
});
