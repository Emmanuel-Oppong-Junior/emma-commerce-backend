-- P10-K.4 (UAT-040): a customer contacts the store about one of their orders or in general and reads the reply; staff
-- with the new support.message permission (Owner, Manager, Support) answer. New tables only, nothing to backfill.

-- CreateEnum
CREATE TYPE "SupportThreadStatus" AS ENUM ('OPEN', 'AWAITING_CUSTOMER', 'CLOSED');

-- CreateEnum
CREATE TYPE "SupportMessageAuthor" AS ENUM ('CUSTOMER', 'STAFF');

-- CreateTable
CREATE TABLE "SupportThread" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "orderId" TEXT,
    "subject" VARCHAR(120) NOT NULL,
    "status" "SupportThreadStatus" NOT NULL DEFAULT 'OPEN',
    "lastCustomerMessageAt" TIMESTAMP(3) NOT NULL,
    "lastStaffMessageAt" TIMESTAMP(3),
    "customerReadAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupportThread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportMessage" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "authorType" "SupportMessageAuthor" NOT NULL,
    "staffId" TEXT,
    "staffDisplayName" VARCHAR(100),
    "body" VARCHAR(2000) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SupportThread_customerId_createdAt_idx" ON "SupportThread"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "SupportThread_status_lastCustomerMessageAt_idx" ON "SupportThread"("status", "lastCustomerMessageAt");

-- CreateIndex
CREATE INDEX "SupportThread_orderId_idx" ON "SupportThread"("orderId");

-- CreateIndex
CREATE INDEX "SupportMessage_threadId_createdAt_idx" ON "SupportMessage"("threadId", "createdAt");

-- CreateIndex
CREATE INDEX "SupportMessage_staffId_idx" ON "SupportMessage"("staffId");

-- AddForeignKey
ALTER TABLE "SupportThread" ADD CONSTRAINT "SupportThread_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportThread" ADD CONSTRAINT "SupportThread_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "SupportThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SupportThread" ADD CONSTRAINT "SupportThread_subject" CHECK (btrim("subject") <> '');
ALTER TABLE "SupportThread" ADD CONSTRAINT "SupportThread_closed" CHECK (("status" = 'CLOSED') = ("closedAt" IS NOT NULL));
ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_body" CHECK (btrim("body") <> '');
ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_author" CHECK (
  ("authorType" = 'STAFF') = ("staffId" IS NOT NULL)
  AND ("authorType" = 'STAFF') = ("staffDisplayName" IS NOT NULL)
);

-- Messages are never edited or deleted one by one. Deleting the thread (or the customer) still removes them: those
-- deletes come from the foreign-key cascade, one trigger level deeper than a direct DELETE.
CREATE FUNCTION "support_message_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only: % refused', TG_TABLE_NAME, TG_OP;
END $$;
CREATE TRIGGER "SupportMessage_append_only" BEFORE UPDATE OR DELETE ON "SupportMessage"
  FOR EACH ROW EXECUTE FUNCTION "support_message_append_only"();

-- Who answers customers: the new support.message permission, held by the Owner (every permission), Manager and
-- Support system roles. Re-runnable: appended only where missing.
UPDATE "StaffRole" SET "permissions" = array_append("permissions", 'support.message'), "updatedAt" = CURRENT_TIMESTAMP
WHERE "isSystem" AND "key" IN ('OWNER', 'MANAGER', 'SUPPORT') AND NOT ('support.message' = ANY ("permissions"));
