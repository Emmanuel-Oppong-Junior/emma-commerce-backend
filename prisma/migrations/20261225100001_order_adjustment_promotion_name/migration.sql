-- Promotion names on order adjustments (P10-O.4): new orders store the name at placement.
ALTER TABLE "OrderAdjustment" ADD COLUMN "promotionName" TEXT;

-- Older adjustments get the promotion's current name (the name when ordered was not kept); re-runnable.
UPDATE "OrderAdjustment" a
SET "promotionName" = p."name"
FROM "Promotion" p
WHERE a."sourceId" = p."id" AND a."promotionName" IS NULL;
