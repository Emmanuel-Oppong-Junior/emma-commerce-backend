-- P10-A.2 (UAT-066): the store's business address, GhanaPost GPS and logo. New nullable columns, no backfill.
ALTER TABLE "Store"
  ADD COLUMN "addressStreet" TEXT,
  ADD COLUMN "addressArea" TEXT,
  ADD COLUMN "addressCity" TEXT,
  ADD COLUMN "addressRegion" "GhanaRegion",
  ADD COLUMN "addressGhanaPostGps" TEXT,
  ADD COLUMN "logoUrl" TEXT;

-- An address is street, city and region together; area and GhanaPost GPS only refine one.
ALTER TABLE "Store" ADD CONSTRAINT "Store_address_complete" CHECK (
  ("addressStreet" IS NULL AND "addressCity" IS NULL AND "addressRegion" IS NULL
     AND "addressArea" IS NULL AND "addressGhanaPostGps" IS NULL)
  OR ("addressStreet" IS NOT NULL AND "addressCity" IS NOT NULL AND "addressRegion" IS NOT NULL)
);
