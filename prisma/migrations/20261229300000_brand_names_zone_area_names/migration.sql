-- P11-C.2. Re-runnable.

-- UAT-108: zone towns and areas as staff typed them (trimmed), for display; matching keeps the normalised "town",
-- "area" and "matchKey". Existing rows keep null and show the normalised form.
ALTER TABLE "ZoneArea" ADD COLUMN IF NOT EXISTS "townName" VARCHAR(100), ADD COLUMN IF NOT EXISTS "areaName" VARCHAR(100);

-- UAT-129: brand names are stored trimmed and are unique ignoring case and spacing (checked by the API under an
-- advisory lock, brand.repository.ts). Existing names are trimmed when the trimmed name is free: not another brand's
-- name already, and not the trimmed name of an older brand (that one takes it). Names that would clash stay as they
-- are, and brands that clash only ignoring case or spacing are neither merged, renamed nor deleted: staff decide.
-- scripts/reports/brand-names-migration-report.sql lists both.
UPDATE "Brand" b
SET "name" = regexp_replace(b."name", '^[[:space:]]+|[[:space:]]+$', '', 'g'), "updatedAt" = CURRENT_TIMESTAMP
WHERE b."name" <> regexp_replace(b."name", '^[[:space:]]+|[[:space:]]+$', '', 'g')
  AND regexp_replace(b."name", '^[[:space:]]+|[[:space:]]+$', '', 'g') <> ''
  AND NOT EXISTS (
    SELECT 1 FROM "Brand" o
    WHERE o."id" <> b."id"
      AND (o."name" = regexp_replace(b."name", '^[[:space:]]+|[[:space:]]+$', '', 'g')
        OR (regexp_replace(o."name", '^[[:space:]]+|[[:space:]]+$', '', 'g')
              = regexp_replace(b."name", '^[[:space:]]+|[[:space:]]+$', '', 'g')
            AND (o."createdAt", o."id") < (b."createdAt", b."id")))
  );
