-- Invoice numbers (P10-O.5, UAT-038): every paid order gets the store's next invoice number, without gaps, in the
-- transaction that accepts its payment, whichever path accepts it (online settlement, cash collection, counter sale).
ALTER TABLE "Store" ADD COLUMN "nextInvoiceNumber" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Store" ADD CONSTRAINT "Store_nextInvoiceNumber_positive" CHECK ("nextInvoiceNumber" > 0);

ALTER TABLE "Order" ADD COLUMN "invoiceNumber" INTEGER;
CREATE UNIQUE INDEX "Order_invoiceNumber_key" ON "Order"("invoiceNumber");

-- Taking a number locks the order row first (so a second accepted attempt of the order waits and sees the number),
-- then the store row, the order every order placement already locks it in.
CREATE FUNCTION "order_invoice_number"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  order_id TEXT;
  current_number INTEGER;
  taken INTEGER;
BEGIN
  SELECT pi."orderId" INTO order_id FROM "PaymentIntent" pi WHERE pi."id" = NEW."intentId";
  SELECT o."invoiceNumber" INTO current_number FROM "Order" o WHERE o."id" = order_id FOR UPDATE;
  IF current_number IS NULL THEN
    UPDATE "Store" SET "nextInvoiceNumber" = "nextInvoiceNumber" + 1 WHERE "singleton"
      RETURNING "nextInvoiceNumber" - 1 INTO taken;
    UPDATE "Order" SET "invoiceNumber" = taken WHERE "id" = order_id;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER "PaymentAttempt_invoice_number" AFTER INSERT OR UPDATE OF "status", "reviewReason", "deleted"
  ON "PaymentAttempt" FOR EACH ROW
  WHEN (NEW."status" = 'CAPTURED' AND NEW."reviewReason" IS NULL AND NOT NEW."deleted")
  EXECUTE FUNCTION "order_invoice_number"();

-- The next invoice number is shown on no cached page, like the next order number.
DROP TRIGGER "Store_catalogue_update" ON "Store";
CREATE TRIGGER "Store_catalogue_update" AFTER UPDATE ON "Store" FOR EACH ROW
  WHEN ((to_jsonb(OLD) - 'nextOrderNumber' - 'nextInvoiceNumber' - 'updatedAt')
    IS DISTINCT FROM (to_jsonb(NEW) - 'nextOrderNumber' - 'nextInvoiceNumber' - 'updatedAt'))
  EXECUTE FUNCTION "catalogue_store_changed"();

-- Orders paid before: numbered in the order of their first accepted payment; re-runnable (numbered ones are skipped).
DO $$
DECLARE
  paid RECORD;
  taken INTEGER;
BEGIN
  FOR paid IN
    SELECT o."id"
    FROM "Order" o
    JOIN "PaymentIntent" pi ON pi."orderId" = o."id"
    JOIN "PaymentAttempt" pa ON pa."intentId" = pi."id"
    WHERE o."invoiceNumber" IS NULL AND pa."status" = 'CAPTURED' AND pa."reviewReason" IS NULL AND NOT pa."deleted"
    GROUP BY o."id"
    ORDER BY min(pa."updatedAt"), o."id"
  LOOP
    UPDATE "Store" SET "nextInvoiceNumber" = "nextInvoiceNumber" + 1 WHERE "singleton"
      RETURNING "nextInvoiceNumber" - 1 INTO taken;
    UPDATE "Order" SET "invoiceNumber" = taken WHERE "id" = paid."id";
  END LOOP;
END $$;
