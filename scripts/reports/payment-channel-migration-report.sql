-- Report of the payment channel migration, P11-P.6 (prisma/migrations/20261229100000_payment_channel_enum).
-- Read-only and safe to re-run: ids, providers, statuses and the old channel text (no personal data).
--   psql "$DATABASE_URL" -f scripts/reports/payment-channel-migration-report.sql

-- Attempts whose old channel text matched no channel their provider takes: they keep it in "legacyChannel" and
-- answer Payment.paymentMethod null. Grouped by provider and text.
SELECT a."provider"::text, a."legacyChannel", a."status"::text, count(*) AS "attempts"
FROM "PaymentAttempt" a
WHERE a."channel" IS NULL
GROUP BY a."provider", a."legacyChannel", a."status"
ORDER BY a."provider"::text, a."legacyChannel", a."status"::text;

-- Channels after the migration, per provider.
SELECT a."provider"::text, COALESCE(a."channel"::text, '(unmapped)') AS "channel", count(*) AS "attempts"
FROM "PaymentAttempt" a
GROUP BY a."provider", a."channel"
ORDER BY 1, 2;
