-- P11-O.1 (UAT-092): a walk-in counter sale without an account can be returned, so a return names no customer then.
ALTER TABLE "ReturnRequest" ALTER COLUMN "userId" DROP NOT NULL;

CREATE FUNCTION "return_request_customer"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."userId" IS NULL AND NOT EXISTS (
    SELECT 1 FROM "Order" o WHERE o."id" = NEW."orderId" AND o."paymentMethod" = 'IN_STORE' AND o."userId" IS NULL
  ) THEN
    RAISE EXCEPTION 'A return names its customer unless it is of a walk-in counter sale without an account'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ReturnRequest_customer" BEFORE INSERT OR UPDATE OF "userId", "orderId" ON "ReturnRequest"
  FOR EACH ROW EXECUTE FUNCTION "return_request_customer"();

-- P11-O.1 (UAT-100): a processed refund of an invoiced order's accepted payment gets a credit note numbered from the
-- store's own sequence, without gaps, in the transaction that processes it, whichever path does (cash, provider
-- webhook, sweep, staff settlement).
ALTER TABLE "Store" ADD COLUMN "nextCreditNoteNumber" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Store" ADD CONSTRAINT "Store_nextCreditNoteNumber_positive" CHECK ("nextCreditNoteNumber" > 0);

ALTER TABLE "Refund" ADD COLUMN "creditNoteNumber" INTEGER;
ALTER TABLE "Refund" ADD COLUMN "creditNoteIssuedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Refund_creditNoteNumber_key" ON "Refund"("creditNoteNumber");
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_credit_note_shape" CHECK (
  ("creditNoteNumber" IS NULL) = ("creditNoteIssuedAt" IS NULL)
  AND ("creditNoteNumber" IS NULL OR "status" = 'PROCESSED')
);

CREATE FUNCTION "refund_credit_note_number"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  taken INTEGER;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "PaymentAttempt" pa
    JOIN "PaymentIntent" pi ON pi."id" = pa."intentId"
    JOIN "Order" o ON o."id" = pi."orderId"
    WHERE pa."id" = NEW."attemptId" AND pa."reviewReason" IS NULL AND NOT pa."deleted" AND o."invoiceNumber" IS NOT NULL
  ) THEN
    RETURN NULL;
  END IF;
  UPDATE "Store" SET "nextCreditNoteNumber" = "nextCreditNoteNumber" + 1 WHERE "singleton"
    RETURNING "nextCreditNoteNumber" - 1 INTO taken;
  UPDATE "Refund" SET "creditNoteNumber" = taken, "creditNoteIssuedAt" = now()
    WHERE "id" = NEW."id" AND "creditNoteNumber" IS NULL;
  RETURN NULL;
END $$;

CREATE TRIGGER "Refund_credit_note_number" AFTER INSERT OR UPDATE OF "status" ON "Refund" FOR EACH ROW
  WHEN (NEW."status" = 'PROCESSED' AND NEW."creditNoteNumber" IS NULL)
  EXECUTE FUNCTION "refund_credit_note_number"();

-- Like the order and invoice numbers, the next credit note number is shown on no cached page.
DROP TRIGGER "Store_catalogue_update" ON "Store";
CREATE TRIGGER "Store_catalogue_update" AFTER UPDATE ON "Store" FOR EACH ROW
  WHEN ((to_jsonb(OLD) - 'nextOrderNumber' - 'nextInvoiceNumber' - 'nextCreditNoteNumber' - 'updatedAt')
    IS DISTINCT FROM (to_jsonb(NEW) - 'nextOrderNumber' - 'nextInvoiceNumber' - 'nextCreditNoteNumber' - 'updatedAt'))
  EXECUTE FUNCTION "catalogue_store_changed"();

-- Refunds processed before: numbered in the order they were last updated; re-runnable (numbered ones are skipped).
DO $$
DECLARE
  done RECORD;
  taken INTEGER;
BEGIN
  FOR done IN
    SELECT r."id", r."updatedAt"
    FROM "Refund" r
    JOIN "PaymentAttempt" pa ON pa."id" = r."attemptId"
    JOIN "PaymentIntent" pi ON pi."id" = pa."intentId"
    JOIN "Order" o ON o."id" = pi."orderId"
    WHERE r."status" = 'PROCESSED' AND r."creditNoteNumber" IS NULL
      AND pa."reviewReason" IS NULL AND NOT pa."deleted" AND o."invoiceNumber" IS NOT NULL
    ORDER BY r."updatedAt", r."id"
  LOOP
    UPDATE "Store" SET "nextCreditNoteNumber" = "nextCreditNoteNumber" + 1 WHERE "singleton"
      RETURNING "nextCreditNoteNumber" - 1 INTO taken;
    UPDATE "Refund" SET "creditNoteNumber" = taken, "creditNoteIssuedAt" = done."updatedAt" WHERE "id" = done."id";
  END LOOP;
END $$;
