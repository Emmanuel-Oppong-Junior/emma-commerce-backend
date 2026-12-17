-- P10-K.1 (UAT-033): a default address per user, the one checkout preselects.
ALTER TABLE "Address" ADD COLUMN "isDefault" BOOLEAN NOT NULL DEFAULT false;

-- Backfill: each user's newest address becomes the default, unless the user already has one (safe to re-run).
UPDATE "Address" AS a
SET "isDefault" = true
WHERE a."id" IN (SELECT DISTINCT ON ("userId") "id" FROM "Address" ORDER BY "userId", "createdAt" DESC, "id" DESC)
  AND NOT EXISTS (SELECT 1 FROM "Address" AS b WHERE b."userId" = a."userId" AND b."isDefault");

CREATE UNIQUE INDEX "Address_one_default_per_user" ON "Address"("userId") WHERE ("isDefault");
