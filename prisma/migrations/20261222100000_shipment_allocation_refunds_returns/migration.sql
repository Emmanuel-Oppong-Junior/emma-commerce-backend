-- UAT-058, UAT-078: a line's units in shipments that are neither cancelled nor returned, plus its units refunded
-- outside returns by refunds that have not failed, never exceed the quantity ordered. A returned shipment gives its
-- units back like a cancelled one; a refunded unit is one that will not ship. A return's refund pays back delivered
-- units, so it is left out. The service checks the same rule under the order row lock; this is the backstop.
CREATE OR REPLACE FUNCTION "shipment_item_within_order"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ordered INTEGER;
  allocated INTEGER;
  refunded INTEGER;
BEGIN
  SELECT oi."quantity" INTO ordered
  FROM "OrderItem" oi JOIN "Shipment" s ON s."orderId" = oi."orderId"
  WHERE oi."id" = NEW."orderItemId" AND s."id" = NEW."shipmentId";
  IF ordered IS NULL THEN
    RAISE EXCEPTION 'ShipmentItem: order line % is not on the order of shipment %', NEW."orderItemId", NEW."shipmentId";
  END IF;
  SELECT COALESCE(sum(si."quantity"), 0) INTO allocated
  FROM "ShipmentItem" si JOIN "Shipment" s ON s."id" = si."shipmentId"
  WHERE si."orderItemId" = NEW."orderItemId" AND s."status"::text NOT IN ('CANCELLED', 'RETURNED')
    AND si."id" <> NEW."id";
  SELECT COALESCE(sum(rl."quantity"), 0) INTO refunded
  FROM "RefundLine" rl JOIN "Refund" r ON r."id" = rl."refundId"
  WHERE rl."orderItemId" = NEW."orderItemId" AND r."status"::text <> 'FAILED' AND r."returnRequestId" IS NULL;
  IF allocated + refunded + NEW."quantity" > ordered THEN
    RAISE EXCEPTION 'ShipmentItem: % units of order line % would be in shipments or refunded, % ordered',
      allocated + refunded + NEW."quantity", NEW."orderItemId", ordered;
  END IF;
  RETURN NEW;
END $$;
