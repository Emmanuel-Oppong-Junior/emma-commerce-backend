-- PaymentAttempt.channel becomes an enum (P11-P.6, UAT-087): how the money moved, CARD, MOBILE_MONEY or CASH; the
-- provider says who handled it. Before, it was free text: the client's paymentMethod (P0-C.1 to P3-A.2, any string),
-- CARD / MOBILE_MONEY (Paystack since P3-A.2), CASH_ON_DELIVERY (COD), CASH / MOBILE_MONEY (counter sales) and
-- card / mobile_money / cash from the demo seeder. The old text moves to "legacyChannel" and stays only on the rows
-- the backfill cannot map (an unknown text, or a channel the provider never takes): see
-- scripts/reports/payment-channel-migration-report.sql.
CREATE TYPE "PaymentChannel" AS ENUM ('CARD', 'MOBILE_MONEY', 'CASH');

ALTER TABLE "PaymentAttempt" RENAME COLUMN "channel" TO "legacyChannel";
ALTER TABLE "PaymentAttempt" ALTER COLUMN "legacyChannel" DROP NOT NULL;
ALTER TABLE "PaymentAttempt" ADD COLUMN "channel" "PaymentChannel";

-- Backfill: re-runnable, only rows without a channel change. The text is compared trimmed, upper case, with spaces and
-- hyphens as underscores. A cash-on-delivery attempt is cash whatever its text; Paystack takes card or mobile money,
-- the counter cash or mobile money.
WITH mapped AS (
  SELECT a."id",
         CASE
           WHEN a."provider" = 'CASH_ON_DELIVERY' THEN 'CASH'
           WHEN a."provider" = 'PAYSTACK' AND k."key" = 'CARD' THEN 'CARD'
           WHEN a."provider" IN ('PAYSTACK', 'IN_STORE') AND k."key" IN ('MOBILE_MONEY', 'MOMO') THEN 'MOBILE_MONEY'
           WHEN a."provider" = 'IN_STORE' AND k."key" = 'CASH' THEN 'CASH'
         END::"PaymentChannel" AS "channel"
  FROM "PaymentAttempt" a
  CROSS JOIN LATERAL (SELECT upper(regexp_replace(btrim(a."legacyChannel"), '[\s-]+', '_', 'g')) AS "key") k
  WHERE a."channel" IS NULL
)
UPDATE "PaymentAttempt" a
SET "channel" = mapped."channel", "legacyChannel" = NULL
FROM mapped
WHERE a."id" = mapped."id" AND mapped."channel" IS NOT NULL;

DO $$
DECLARE
  unmapped integer;
BEGIN
  SELECT count(*) INTO unmapped FROM "PaymentAttempt" WHERE "channel" IS NULL;
  IF unmapped > 0 THEN
    RAISE NOTICE '% payment attempt(s) kept their old channel text in "legacyChannel" (no channel could be mapped)', unmapped;
  END IF;
END $$;

-- Every attempt has exactly one of the two, and a channel its provider takes. An unmapped legacy row with no text at
-- all cannot exist: the old column was NOT NULL.
ALTER TABLE "PaymentAttempt" DROP CONSTRAINT IF EXISTS "PaymentAttempt_channel_check";
ALTER TABLE "PaymentAttempt" ADD CONSTRAINT "PaymentAttempt_channel_check" CHECK (
  ("channel" IS NULL) <> ("legacyChannel" IS NULL)
  AND (
    "channel" IS NULL
    OR ("provider" = 'PAYSTACK' AND "channel" IN ('CARD', 'MOBILE_MONEY'))
    OR ("provider" = 'CASH_ON_DELIVERY' AND "channel" = 'CASH')
    OR ("provider" = 'IN_STORE' AND "channel" IN ('CASH', 'MOBILE_MONEY'))
  )
);
