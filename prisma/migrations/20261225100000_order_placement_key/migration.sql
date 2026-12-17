-- createOrder idempotency (P10-O.3): a repeat with the same key returns the order the first placement wrote.
ALTER TABLE "Order" ADD COLUMN "placementKey" TEXT;

CREATE UNIQUE INDEX "Order_placementKey_key" ON "Order"("placementKey");
