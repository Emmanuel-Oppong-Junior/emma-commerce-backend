-- P10-C.2 (UAT-051): one product state instead of two switches. A product was public only with isActive true AND
-- status PUBLISHED; status alone now decides (only PUBLISHED is on the shop). Every row keeps its visibility:
-- isActive false (archived by archiveProduct) becomes ARCHIVED, a null status DRAFT. Re-runnable: each step only
-- touches rows still needing it, and the isActive steps are skipped once the column is gone.
-- No trigger or function reads Product."isActive"; the catalogue purge triggers fire on any Product update, so the
-- status backfill purges the CDN like any other catalogue change.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'Product' AND column_name = 'isActive'
  ) THEN
    UPDATE "Product" SET "status" = 'ARCHIVED' WHERE NOT "isActive" AND "status" IS DISTINCT FROM 'ARCHIVED';
  END IF;
END $$;

UPDATE "Product" SET "status" = 'DRAFT' WHERE "status" IS NULL;

-- publishedAt means "first published": published rows from before it was stamped get their creation time.
UPDATE "Product" SET "publishedAt" = "createdAt" WHERE "status" = 'PUBLISHED' AND "publishedAt" IS NULL;

ALTER TABLE "Product" ALTER COLUMN "status" SET NOT NULL;

DROP INDEX IF EXISTS "Product_isActive_status_idx";
ALTER TABLE "Product" DROP COLUMN IF EXISTS "isActive";
CREATE INDEX IF NOT EXISTS "Product_status_idx" ON "Product"("status");
