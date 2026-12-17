-- A zone town or area may name its region (UAT-061), so a town name found in several regions belongs to a zone per
-- region: matchKey TOWN:<REGION>|<town> and AREA:<REGION>|<town>|<area> next to the region-less TOWN:<town> and
-- AREA:<town>|<area> (shipping-zones/zone-matching.ts matchKey). Existing rows have no region and keep their keys.
ALTER TABLE "ZoneArea" DROP CONSTRAINT "ZoneArea_shape_check";

ALTER TABLE "ZoneArea" ADD CONSTRAINT "ZoneArea_shape_check" CHECK (
  ("level" = 'REGION' AND "region" IS NOT NULL AND "town" IS NULL AND "area" IS NULL
     AND "matchKey" = 'REGION:' || "region"::text)
  OR ("level" = 'TOWN' AND "town" <> '' AND "area" IS NULL
     AND "matchKey" = 'TOWN:' || COALESCE("region"::text || '|', '') || "town")
  OR ("level" = 'AREA' AND "town" <> '' AND "area" <> ''
     AND "matchKey" = 'AREA:' || COALESCE("region"::text || '|', '') || "town" || '|' || "area")
);
