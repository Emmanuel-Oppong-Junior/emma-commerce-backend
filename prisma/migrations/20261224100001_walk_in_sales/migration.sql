-- P10-W.1 (UAT-046): a cashier sells to a customer at the shop counter. Expand only: existing orders are not IN_STORE,
-- have a contact phone and no seller, so every new CHECK holds for them; nothing to backfill.

-- Who sold a counter sale, and the cash the customer handed over.
ALTER TABLE "Order" ADD COLUMN "placedById" TEXT;
ALTER TABLE "Order" ALTER COLUMN "contactPhone" DROP NOT NULL;
ALTER TABLE "CashCollection" ADD COLUMN "amountTendered" DECIMAL(14,2);

CREATE INDEX "Order_placedById_createdAt_idx" ON "Order"("placedById", "createdAt");
ALTER TABLE "Order" ADD CONSTRAINT "Order_placedById_fkey" FOREIGN KEY ("placedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A counter sale has its cashier, is handed over at the counter (PICKUP) and may be anonymous: no account, phone or
-- email. Every other order keeps its contact phone, and a guest order (no account, not IN_STORE) its verified phone.
ALTER TABLE "Order" ADD CONSTRAINT "Order_in_store_placed_by" CHECK (("paymentMethod" = 'IN_STORE') = ("placedById" IS NOT NULL));
ALTER TABLE "Order" ADD CONSTRAINT "Order_in_store_pickup" CHECK ("paymentMethod" <> 'IN_STORE' OR "fulfillmentType" = 'PICKUP');
ALTER TABLE "Order" ADD CONSTRAINT "Order_contact_phone" CHECK ("contactPhone" IS NOT NULL OR "paymentMethod" = 'IN_STORE');
ALTER TABLE "Order" DROP CONSTRAINT "Order_guest_verified_phone";
ALTER TABLE "Order" ADD CONSTRAINT "Order_guest_verified_phone" CHECK (
  "userId" IS NOT NULL
  OR "paymentMethod" = 'IN_STORE'
  OR ("guestPhone" IS NOT NULL AND "guestPhoneVerifiedAt" IS NOT NULL AND "contactName" IS NOT NULL)
);
ALTER TABLE "Order" DROP CONSTRAINT "Order_contact_email";
ALTER TABLE "Order" ADD CONSTRAINT "Order_contact_email" CHECK (
  "contactEmail" IS NOT NULL OR "guestPhone" IS NOT NULL OR "paymentMethod" = 'IN_STORE'
);

ALTER TABLE "CashCollection" ADD CONSTRAINT "CashCollection_amountTendered_check" CHECK (
  "amountTendered" IS NULL OR "amountTendered" >= "amount"
);

-- In-store payments are recorded by staff, never served by an online provider.
ALTER TABLE "Store" DROP CONSTRAINT "Store_cardPaymentProvider_online";
ALTER TABLE "Store" ADD CONSTRAINT "Store_cardPaymentProvider_online" CHECK ("cardPaymentProvider" NOT IN ('CASH_ON_DELIVERY', 'IN_STORE'));
ALTER TABLE "Store" DROP CONSTRAINT "Store_mobileMoneyPaymentProvider_online";
ALTER TABLE "Store" ADD CONSTRAINT "Store_mobileMoneyPaymentProvider_online" CHECK ("mobileMoneyPaymentProvider" NOT IN ('CASH_ON_DELIVERY', 'IN_STORE'));
ALTER TABLE "PaymentProviderConfig" DROP CONSTRAINT "PaymentProviderConfig_provider_online";
ALTER TABLE "PaymentProviderConfig" ADD CONSTRAINT "PaymentProviderConfig_provider_online" CHECK ("provider" NOT IN ('CASH_ON_DELIVERY', 'IN_STORE'));

-- The new order.counter_sale permission: the Owner (who holds every permission; the row is kept complete), the Manager
-- and the Cashier. Re-runnable: appended only where missing.
UPDATE "StaffRole" SET "permissions" = array_append("permissions", 'order.counter_sale'), "updatedAt" = CURRENT_TIMESTAMP
WHERE "isSystem" AND "key" IN ('OWNER', 'MANAGER', 'CASHIER') AND NOT ('order.counter_sale' = ANY ("permissions"));
