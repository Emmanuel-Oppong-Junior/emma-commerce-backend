-- Counter-sale mobile money references are stored normalised (P11-P.1, UAT-091): whitespace removed, upper case.
-- Re-runnable: only rows not yet normalised change. Two stored references that normalise alike cannot both take the
-- normalised form (references are unique): the oldest takes it when it is free, the others stay as stored and are
-- counted in the notice below for staff to review.
WITH candidates AS (
  SELECT "id", 'momo:' || upper(regexp_replace(substr("reference", 6), '\s', '', 'g')) AS "normalised", "createdAt"
  FROM "PaymentAttempt"
  WHERE "provider" = 'IN_STORE' AND "reference" LIKE 'momo:%'
),
chosen AS (
  SELECT DISTINCT ON (c."normalised") c."id", c."normalised"
  FROM candidates c
  JOIN "PaymentAttempt" a ON a."id" = c."id"
  WHERE a."reference" <> c."normalised"
    AND NOT EXISTS (SELECT 1 FROM "PaymentAttempt" other WHERE other."reference" = c."normalised")
  ORDER BY c."normalised", c."createdAt", c."id"
)
UPDATE "PaymentAttempt" a
SET "reference" = chosen."normalised"
FROM chosen
WHERE a."id" = chosen."id";

DO $$
DECLARE
  left_as_stored integer;
BEGIN
  SELECT count(*) INTO left_as_stored
  FROM "PaymentAttempt"
  WHERE "provider" = 'IN_STORE' AND "reference" LIKE 'momo:%'
    AND "reference" <> 'momo:' || upper(regexp_replace(substr("reference", 6), '\s', '', 'g'));
  IF left_as_stored > 0 THEN
    RAISE NOTICE '% counter-sale mobile money reference(s) collide with another sale once normalised and were left as stored', left_as_stored;
  END IF;
END $$;
