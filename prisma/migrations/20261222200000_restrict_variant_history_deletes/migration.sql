-- UAT-049: deleting a variant (or its product) cascaded away its stock ledger, purchase lines, transfer and stock-take
-- lines, lots, serial units and cost history. These rows now block the delete; staff archive the product or variant.

ALTER TABLE "StockLevel" DROP CONSTRAINT "StockLevel_variantId_fkey";
ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "Variant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "StockReservation" DROP CONSTRAINT "StockReservation_variantId_fkey";
ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "Variant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "StockMovement" DROP CONSTRAINT "StockMovement_variantId_fkey";
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "Variant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Deleting a lot cascaded into its ledger movements the same way.
ALTER TABLE "StockMovement" DROP CONSTRAINT "StockMovement_lotId_fkey";
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "Lot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "StockTransferLine" DROP CONSTRAINT "StockTransferLine_variantId_fkey";
ALTER TABLE "StockTransferLine" ADD CONSTRAINT "StockTransferLine_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "Variant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "StockTakeLine" DROP CONSTRAINT "StockTakeLine_variantId_fkey";
ALTER TABLE "StockTakeLine" ADD CONSTRAINT "StockTakeLine_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "Variant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Lot" DROP CONSTRAINT "Lot_variantId_fkey";
ALTER TABLE "Lot" ADD CONSTRAINT "Lot_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "Variant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SerialUnit" DROP CONSTRAINT "SerialUnit_variantId_fkey";
ALTER TABLE "SerialUnit" ADD CONSTRAINT "SerialUnit_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "Variant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PurchaseOrderLine" DROP CONSTRAINT "PurchaseOrderLine_variantId_fkey";
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "Variant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CostChange" DROP CONSTRAINT "CostChange_variantId_fkey";
ALTER TABLE "CostChange" ADD CONSTRAINT "CostChange_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "Variant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
