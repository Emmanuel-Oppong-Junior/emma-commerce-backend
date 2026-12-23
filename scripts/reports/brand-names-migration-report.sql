-- What the P11-C.2 brand name migration (20261229300000) left for staff (read-only).
-- Run: psql "$DATABASE_URL" -f scripts/reports/brand-names-migration-report.sql

-- Brands whose names are the same ignoring case and spacing: none was merged, renamed or deleted. Rename all but one
-- (updateBrand), or move their products to one brand and delete the others (deleteBrand refuses a brand in use).
SELECT lower(btrim(regexp_replace(b."name", '[[:space:]]+', ' ', 'g'))) AS name_key,
       b."id", b."name", b."createdAt",
       (SELECT count(*) FROM "Product" p WHERE p."brandId" = b."id") AS products
FROM "Brand" b
WHERE EXISTS (
  SELECT 1 FROM "Brand" o
  WHERE o."id" <> b."id"
    AND lower(btrim(regexp_replace(o."name", '[[:space:]]+', ' ', 'g')))
      = lower(btrim(regexp_replace(b."name", '[[:space:]]+', ' ', 'g')))
)
ORDER BY name_key, b."createdAt", b."id";

-- Names still stored with leading or trailing spaces, because the trimmed name belongs to another brand.
SELECT b."id", b."name", b."createdAt"
FROM "Brand" b
WHERE b."name" <> regexp_replace(b."name", '^[[:space:]]+|[[:space:]]+$', '', 'g')
ORDER BY b."createdAt", b."id";
