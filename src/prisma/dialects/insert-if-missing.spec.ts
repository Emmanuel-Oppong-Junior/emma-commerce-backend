import { Prisma } from '../../generated/prisma/client';
import { insertIfMissing } from './insert-if-missing';

const into = Prisma.sql`"StockLevel" ("id", "variantId", "locationId")`;
const values = Prisma.sql`VALUES (${'v_l'}, ${'v'}, ${'l'})`;
const flat = (sql: Prisma.Sql) => sql.sql.replace(/\s+/g, ' ');

describe('insertIfMissing', () => {
  describe('on PostgreSQL', () => {
    it('does nothing on a conflict of any unique key, the primary key too, even when the key is named', () => {
      const sql = insertIfMissing(into, values, { key: ['variantId', 'locationId'], thenUpdate: true }, 'postgresql');
      expect(sql.text).toBe(
        'INSERT INTO "StockLevel" ("id", "variantId", "locationId") VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      );
      expect(sql.values).toEqual(['v_l', 'v', 'l']);
    });

    it('does nothing on a conflict of any unique key when none is named', () => {
      const select = Prisma.sql`SELECT ${'v_l'}, v."id", ${'l'} FROM "Variant" v`;
      expect(flat(insertIfMissing(into, select, {}, 'postgresql'))).toBe(
        'INSERT INTO "StockLevel" ("id", "variantId", "locationId") SELECT ?, v."id", ? FROM "Variant" v ' +
          'ON CONFLICT DO NOTHING',
      );
    });
  });

  describe('on MySQL', () => {
    it('locks an existing row for the update that follows: a no-op ON DUPLICATE KEY UPDATE', () => {
      const sql = insertIfMissing(into, values, { key: ['variantId', 'locationId'], thenUpdate: true }, 'mysql');
      expect(sql.sql).toBe(
        'INSERT INTO "StockLevel" ("id", "variantId", "locationId") VALUES (?, ?, ?) ' +
          'ON DUPLICATE KEY UPDATE "variantId" = "variantId"',
      );
      expect(sql.values).toEqual(['v_l', 'v', 'l']);
    });

    it('otherwise skips the duplicate with INSERT IGNORE, whatever the key', () => {
      expect(insertIfMissing(into, values, { key: ['variantId'] }, 'mysql').sql).toBe(
        'INSERT IGNORE INTO "StockLevel" ("id", "variantId", "locationId") VALUES (?, ?, ?)',
      );
      expect(insertIfMissing(into, values, {}, 'mysql').sql).toBe(
        'INSERT IGNORE INTO "StockLevel" ("id", "variantId", "locationId") VALUES (?, ?, ?)',
      );
    });
  });

  it('needs the key columns to lock an existing row for update', () => {
    expect(() => insertIfMissing(into, values, { thenUpdate: true }, 'mysql')).toThrow(/needs the key columns/);
  });

  it('refuses a key that is not a plain column name', () => {
    expect(() => insertIfMissing(into, values, { key: ['id"; DROP TABLE x; --'] }, 'postgresql')).toThrow(
      /is not a column name/,
    );
  });
});
