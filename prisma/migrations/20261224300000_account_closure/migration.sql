-- P10-K.5: a customer closes their account (Ghana Data Protection Act 2012, erasure). The row stays for the orders,
-- payments and reviews it owns; its personal data is cleared and it can never sign in again.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "closedAt" TIMESTAMP(3);

ALTER TABLE "User" DROP CONSTRAINT IF EXISTS "User_closed_is_inactive";
ALTER TABLE "User" ADD CONSTRAINT "User_closed_is_inactive" CHECK ("closedAt" IS NULL OR "isActive" = false);

-- Marketing consent withdrawn by the closure itself.
ALTER TYPE "ConsentSource" ADD VALUE IF NOT EXISTS 'ACCOUNT_CLOSED';
