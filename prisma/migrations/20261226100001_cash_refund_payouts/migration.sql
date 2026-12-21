-- P11-P.2 (UAT-093, decision D2): a CASH refund names the staff member who paid it out; the payout comes off their
-- unremitted cash and is netted in exactly one remittance. No backfill: who paid out earlier cash refunds is not known.

-- CreateTable
CREATE TABLE "CashRefundPayout" (
    "id" TEXT NOT NULL,
    "refundId" TEXT NOT NULL,
    "paidOutById" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "paidOutAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "remittanceId" TEXT,

    CONSTRAINT "CashRefundPayout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CashRefundPayout_refundId_key" ON "CashRefundPayout"("refundId");

-- CreateIndex
CREATE INDEX "CashRefundPayout_paidOutById_paidOutAt_idx" ON "CashRefundPayout"("paidOutById", "paidOutAt");

-- CreateIndex
CREATE INDEX "CashRefundPayout_remittanceId_idx" ON "CashRefundPayout"("remittanceId");

-- AddForeignKey
ALTER TABLE "CashRefundPayout" ADD CONSTRAINT "CashRefundPayout_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "Refund"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashRefundPayout" ADD CONSTRAINT "CashRefundPayout_paidOutById_fkey" FOREIGN KEY ("paidOutById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashRefundPayout" ADD CONSTRAINT "CashRefundPayout_remittanceId_fkey" FOREIGN KEY ("remittanceId") REFERENCES "CashRemittance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CashRefundPayout" ADD CONSTRAINT "CashRefundPayout_amount_positive" CHECK ("amount" > 0);

-- A payout changes once, when it is remitted: remittanceId goes from null to a remittance and nothing else changes.
CREATE FUNCTION "cash_refund_payout_remit_once"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."remittanceId" IS NULL AND NEW."remittanceId" IS NOT NULL
     AND (to_jsonb(OLD) - 'remittanceId') = (to_jsonb(NEW) - 'remittanceId') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Rows in "%" are financial records: only an unremitted payout can be linked to a remittance', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER "CashRefundPayout_remit_once" BEFORE UPDATE ON "CashRefundPayout"
  FOR EACH ROW EXECUTE FUNCTION "cash_refund_payout_remit_once"();
