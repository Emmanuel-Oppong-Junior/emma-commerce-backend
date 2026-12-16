-- Staff order search (P10-O.2, UAT-043) and whose order it is (UAT-044).
--
-- Order and User can be large: in production create these indexes before the deploy with CREATE INDEX CONCURRENTLY
-- (same names and definitions, see docs/runbooks/zero-downtime-migrations.md); IF NOT EXISTS then makes them no-ops
-- here. pg_trgm exists since 20261212100000_product_search.
CREATE INDEX IF NOT EXISTS "Order_contactPhone_idx" ON "Order"("contactPhone");
CREATE INDEX IF NOT EXISTS "Order_contactName_trgm_idx" ON "Order" USING GIN ("contactName" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "Order_contactEmail_trgm_idx" ON "Order" USING GIN ("contactEmail" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "User_name_trgm_idx" ON "User" USING GIN ("name" gin_trgm_ops);

-- Customer orders now snapshot the account's name as contactName at placement. Backfill older ones with the account's
-- current name (the closest record there is). Guest orders, attached or not, keep the name the guest gave.
-- Re-runnable: only orders still without a contact name change.
UPDATE "Order" o
SET "contactName" = u."name"
FROM "User" u
WHERE o."userId" = u."id"
  AND o."contactName" IS NULL
  AND u."name" IS NOT NULL;
