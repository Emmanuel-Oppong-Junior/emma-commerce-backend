-- P10-K.3 (UAT-081): when the customer was reminded that the lot's points are about to expire; null = not yet. The
-- daily loyalty job reminds each lot once. No backfill: lots already close to expiry are reminded on the next run.
ALTER TABLE "LoyaltyLot" ADD COLUMN "expiryReminderSentAt" TIMESTAMP(3);
