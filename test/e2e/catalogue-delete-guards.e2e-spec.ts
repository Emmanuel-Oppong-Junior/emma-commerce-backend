import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { BUILD_DIALECT } from '../../src/prisma/dialects/build-dialect';
import { createTestApp } from '../helpers/app.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { resetDb, seedMinimal } from '../helpers/db.helper';
import { signInAdmin } from '../helpers/auth.helper';
import { insertBrand, insertProduct } from '../helpers/catalogue.helper';

const HISTORY_TABLES = [
  'StockLevel',
  'StockReservation',
  'StockMovement',
  'StockTransferLine',
  'StockTakeLine',
  'Lot',
  'SerialUnit',
  'PurchaseOrderLine',
  'CostChange',
];

const onPostgres = BUILD_DIALECT === 'postgresql';
/** ON DELETE RESTRICT as each database lists it: pg_constraint.confdeltype, information_schema's DELETE_RULE. */
const RESTRICT = onPostgres ? 'r' : 'RESTRICT';

describe('Deleting catalogue entries with history (e2e, UAT-049, UAT-050)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;

  const gql = (query: string) => gqlRequest(app, query, undefined, adminToken).expect(200);

  /** Each foreign key referring to Variant: the referring table and its delete rule. */
  const variantDeleteRules = async (): Promise<{ table: string; onDelete: string }[]> => {
    if (onPostgres) {
      const rules = await prisma.$queryRaw<{ table: string; onDelete: string }[]>`
        SELECT c.conrelid::regclass::text AS "table", c.confdeltype::text AS "onDelete"
        FROM pg_constraint c
        WHERE c.contype = 'f' AND c.confrelid = '"Variant"'::regclass`;
      return rules.map((rule) => ({ ...rule, table: rule.table.replace(/"/g, '') }));
    }
    return prisma.$queryRaw<{ table: string; onDelete: string }[]>`
      SELECT TABLE_NAME AS "table", DELETE_RULE AS "onDelete" FROM information_schema.REFERENTIAL_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = 'Variant'`;
  };

  const deleteRuleOf = async (table: string, constraint: string): Promise<string | undefined> => {
    const [rule] = onPostgres
      ? await prisma.$queryRaw<{ onDelete: string }[]>`
          SELECT confdeltype::text AS "onDelete" FROM pg_constraint WHERE conname = ${constraint}`
      : await prisma.$queryRaw<{ onDelete: string }[]>`
          SELECT DELETE_RULE AS "onDelete" FROM information_schema.REFERENTIAL_CONSTRAINTS
          WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = ${table} AND CONSTRAINT_NAME = ${constraint}`;
    return rule?.onDelete;
  };

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    await resetDb(prisma);
    await seedMinimal(prisma);
    adminToken = await signInAdmin(app);
  });

  afterAll(() => app.close());

  describe('products and variants (UAT-049)', () => {
    it('refuses to delete a product with stock history and keeps its ledger', async () => {
      const before = await prisma.stockMovement.count({ where: { variantId: 'seed_var_draft' } });

      const res = await gql(`mutation { permanentlyDeleteProduct(productId: "seed_prod_draft") { id } }`);

      expect(res.body.errors[0].extensions).toMatchObject({ code: 'CONFLICT', reason: 'PRODUCT_HAS_HISTORY' });
      expect(res.body.errors[0].message).toContain('archive it instead');
      expect(await prisma.product.count({ where: { id: 'seed_prod_draft' } })).toBe(1);
      expect(before).toBeGreaterThan(0);
      expect(await prisma.stockMovement.count({ where: { variantId: 'seed_var_draft' } })).toBe(before);
    });

    it('deletes a product created by mistake that has no history', async () => {
      await insertProduct(prisma, {
        id: 'guard_mistake',
        name: 'Created by mistake',
        categoryId: 'seed_cat',
        variants: { create: { id: 'guard_mistake_var', sku: 'GUARD-MISTAKE', basePrice: '10.00', price: '10.00' } },
      });

      const res = await gql(`mutation { permanentlyDeleteProduct(productId: "guard_mistake") { id } }`);

      expect(res.body.errors).toBeUndefined();
      expect(await prisma.product.count({ where: { id: 'guard_mistake' } })).toBe(0);
    });

    it('refuses to delete a variant with stock history with a reason', async () => {
      await prisma.variant.create({
        data: {
          id: 'seed_var1_b',
          productId: 'seed_prod1',
          sku: 'SEED-LAP-B',
          optionsKey: 'guard',
          basePrice: '5.00',
          price: '5.00',
        },
      });
      await prisma.$executeRaw`
        INSERT INTO "StockLevel" ("id", "variantId", "locationId", "updatedAt")
        SELECT 'guard_level', 'seed_var1_b', "id", CURRENT_TIMESTAMP FROM "StockLocation" WHERE "isDefault"`;

      const res = await gql(`mutation { deleteVariant(variantId: "seed_var1_b") { id } }`);

      expect(res.body.errors[0].extensions).toMatchObject({ code: 'CONFLICT', reason: 'VARIANT_HAS_HISTORY' });
      expect(res.body.errors[0].message).toContain('1 stock level(s)');
      expect(await prisma.variant.count({ where: { id: 'seed_var1_b' } })).toBe(1);
    });

    it('never lets the database cascade a variant delete into its history', async () => {
      await expect(prisma.variant.delete({ where: { id: 'seed_var2' } })).rejects.toThrow();
      await expect(prisma.product.delete({ where: { id: 'seed_prod2' } })).rejects.toThrow();
      expect(await prisma.stockMovement.count({ where: { variantId: 'seed_var2' } })).toBeGreaterThan(0);

      const rules = await variantDeleteRules();
      const history = rules.filter((rule) => HISTORY_TABLES.includes(rule.table));
      expect(history.map((rule) => rule.table).sort()).toEqual([...HISTORY_TABLES].sort());
      expect(history.filter((rule) => rule.onDelete !== RESTRICT)).toEqual([]);
      expect(await deleteRuleOf('StockMovement', 'StockMovement_lotId_fkey')).toBe(RESTRICT);
    });
  });

  describe('brands (UAT-050)', () => {
    it('refuses to delete a brand products use and leaves them branded', async () => {
      const res = await gql(`mutation { deleteBrand(id: "seed_brand") { id } }`);

      expect(res.body.errors[0].extensions).toMatchObject({ code: 'CONFLICT', reason: 'BRAND_IN_USE' });
      await expect(prisma.brand.delete({ where: { id: 'seed_brand' } })).rejects.toThrow();
      expect(await prisma.product.count({ where: { brandId: 'seed_brand' } })).toBeGreaterThan(0);
    });

    it('deletes a brand no product uses', async () => {
      await insertBrand(prisma, { id: 'guard_brand', name: 'Unused brand' });

      const res = await gql(`mutation { deleteBrand(id: "guard_brand") { id } }`);

      expect(res.body.errors).toBeUndefined();
      expect(await prisma.brand.count({ where: { id: 'guard_brand' } })).toBe(0);
    });
  });
});
