-- Guard triggers for MySQL 8 and MariaDB 10.6+ (ADR-0018 §6): the database's second line of defence that the
-- PostgreSQL migrations give through triggers (and one CHECK MySQL cannot hold). The application's own checks (row
-- locks, conditional updates) hold without them; a host that refuses triggers runs without this file.
--
-- Install with `npm run guards:mysql` (src/prisma/mysql/install-guards.ts): every trigger here or none, re-runnable, and a
-- plain message when the host refuses triggers. `mysql <database> < prisma/mysql/guards.sql` also works but can stop
-- half-way. A new guard, or a column added to a table whose guard lists its columns, changes this file; the installer
-- then replaces the triggers. `npm run drift:mysql` reports whether they are installed.
--
-- * MySQL and MariaDB fire no trigger for a foreign key's cascade, so deleting a parent still removes its history
--   rows, as PostgreSQL allows below the first trigger level (pg_trigger_depth() > 1).
-- * The guards that stand for PostgreSQL triggers stand down in a session that turned foreign_key_checks off (bulk
--   loads, restores, the e2e table resets), as PostgreSQL's triggers do under session_replication_role = replica; the
--   application never turns it off. Banner_link_check stands for a CHECK and always holds.
-- * Messages and SQLSTATEs follow PostgreSQL's: 23001 restrict_violation for the financial records, 23514
--   check_violation, 45000 for PostgreSQL's raise_exception. SIGNAL keeps at most 128 characters of a message.
-- * Identifiers in backticks and strings in single quotes, so the sql_mode of the installing session does not matter.

DELIMITER //

-- 1. The payment ledger (baseline, partial refunds, cash remittances): financial records, never deleted. Remittances are
-- never changed either; a collection or refund payout changes once, when a remittance takes it, and nothing else of it.

DROP TRIGGER IF EXISTS `PaymentIntent_forbid_delete`//
CREATE TRIGGER `PaymentIntent_forbid_delete` BEFORE DELETE ON `PaymentIntent` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '23001' SET MESSAGE_TEXT = 'Rows in "PaymentIntent" are financial records and cannot be deleted';
  END IF;
END//

DROP TRIGGER IF EXISTS `PaymentAttempt_forbid_delete`//
CREATE TRIGGER `PaymentAttempt_forbid_delete` BEFORE DELETE ON `PaymentAttempt` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '23001' SET MESSAGE_TEXT = 'Rows in "PaymentAttempt" are financial records and cannot be deleted';
  END IF;
END//

DROP TRIGGER IF EXISTS `Refund_forbid_delete`//
CREATE TRIGGER `Refund_forbid_delete` BEFORE DELETE ON `Refund` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '23001' SET MESSAGE_TEXT = 'Rows in "Refund" are financial records and cannot be deleted';
  END IF;
END//

DROP TRIGGER IF EXISTS `RefundLine_forbid_delete`//
CREATE TRIGGER `RefundLine_forbid_delete` BEFORE DELETE ON `RefundLine` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '23001' SET MESSAGE_TEXT = 'Rows in "RefundLine" are financial records and cannot be deleted';
  END IF;
END//

DROP TRIGGER IF EXISTS `CashCollection_forbid_delete`//
CREATE TRIGGER `CashCollection_forbid_delete` BEFORE DELETE ON `CashCollection` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '23001' SET MESSAGE_TEXT = 'Rows in "CashCollection" are financial records and cannot be deleted';
  END IF;
END//

DROP TRIGGER IF EXISTS `CashRemittance_forbid_delete`//
CREATE TRIGGER `CashRemittance_forbid_delete` BEFORE DELETE ON `CashRemittance` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '23001' SET MESSAGE_TEXT = 'Rows in "CashRemittance" are financial records and cannot be deleted';
  END IF;
END//

DROP TRIGGER IF EXISTS `CashRemittance_forbid_update`//
CREATE TRIGGER `CashRemittance_forbid_update` BEFORE UPDATE ON `CashRemittance` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '23001' SET MESSAGE_TEXT = 'Rows in "CashRemittance" are financial records and cannot be changed';
  END IF;
END//

-- Every column but remittanceId is listed (PostgreSQL compares the whole rows); a new column of the table goes here.
DROP TRIGGER IF EXISTS `CashCollection_remit_once`//
CREATE TRIGGER `CashCollection_remit_once` BEFORE UPDATE ON `CashCollection` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 AND NOT (
    OLD.`remittanceId` IS NULL AND NEW.`remittanceId` IS NOT NULL
    AND NEW.`id` <=> OLD.`id`
    AND NEW.`orderId` <=> OLD.`orderId`
    AND NEW.`attemptId` <=> OLD.`attemptId`
    AND NEW.`riderId` <=> OLD.`riderId`
    AND NEW.`recordedById` <=> OLD.`recordedById`
    AND NEW.`amount` <=> OLD.`amount`
    AND NEW.`amountTendered` <=> OLD.`amountTendered`
    AND NEW.`currency` <=> OLD.`currency`
    AND NEW.`collectedAt` <=> OLD.`collectedAt`
    AND NEW.`createdAt` <=> OLD.`createdAt`
  ) THEN
    SIGNAL SQLSTATE '23001' SET MESSAGE_TEXT =
      'Rows in "CashCollection" are financial records: only an unremitted collection can be linked to a remittance';
  END IF;
END//

DROP TRIGGER IF EXISTS `CashRefundPayout_remit_once`//
CREATE TRIGGER `CashRefundPayout_remit_once` BEFORE UPDATE ON `CashRefundPayout` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 AND NOT (
    OLD.`remittanceId` IS NULL AND NEW.`remittanceId` IS NOT NULL
    AND NEW.`id` <=> OLD.`id`
    AND NEW.`refundId` <=> OLD.`refundId`
    AND NEW.`paidOutById` <=> OLD.`paidOutById`
    AND NEW.`amount` <=> OLD.`amount`
    AND NEW.`currency` <=> OLD.`currency`
    AND NEW.`paidOutAt` <=> OLD.`paidOutAt`
    AND NEW.`createdAt` <=> OLD.`createdAt`
  ) THEN
    SIGNAL SQLSTATE '23001' SET MESSAGE_TEXT =
      'Rows in "CashRefundPayout" are financial records: only an unremitted payout can be linked to a remittance';
  END IF;
END//

-- 2. Append-only histories: a row is never changed and never deleted on its own (its parent's cascade removes it).

DROP TRIGGER IF EXISTS `StockMovement_append_only_update`//
CREATE TRIGGER `StockMovement_append_only_update` BEFORE UPDATE ON `StockMovement` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'StockMovement is append-only: UPDATE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `StockMovement_append_only_delete`//
CREATE TRIGGER `StockMovement_append_only_delete` BEFORE DELETE ON `StockMovement` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'StockMovement is append-only: DELETE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `PriceChange_append_only_update`//
CREATE TRIGGER `PriceChange_append_only_update` BEFORE UPDATE ON `PriceChange` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PriceChange is append-only: UPDATE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `PriceChange_append_only_delete`//
CREATE TRIGGER `PriceChange_append_only_delete` BEFORE DELETE ON `PriceChange` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PriceChange is append-only: DELETE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `DisputeNote_append_only_update`//
CREATE TRIGGER `DisputeNote_append_only_update` BEFORE UPDATE ON `DisputeNote` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DisputeNote is append-only: UPDATE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `DisputeNote_append_only_delete`//
CREATE TRIGGER `DisputeNote_append_only_delete` BEFORE DELETE ON `DisputeNote` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DisputeNote is append-only: DELETE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `DisputeEvent_append_only_update`//
CREATE TRIGGER `DisputeEvent_append_only_update` BEFORE UPDATE ON `DisputeEvent` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DisputeEvent is append-only: UPDATE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `DisputeEvent_append_only_delete`//
CREATE TRIGGER `DisputeEvent_append_only_delete` BEFORE DELETE ON `DisputeEvent` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DisputeEvent is append-only: DELETE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `SerialUnitEvent_append_only_update`//
CREATE TRIGGER `SerialUnitEvent_append_only_update` BEFORE UPDATE ON `SerialUnitEvent` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'SerialUnitEvent is append-only: UPDATE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `SerialUnitEvent_append_only_delete`//
CREATE TRIGGER `SerialUnitEvent_append_only_delete` BEFORE DELETE ON `SerialUnitEvent` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'SerialUnitEvent is append-only: DELETE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `CostChange_append_only_update`//
CREATE TRIGGER `CostChange_append_only_update` BEFORE UPDATE ON `CostChange` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CostChange is append-only: UPDATE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `CostChange_append_only_delete`//
CREATE TRIGGER `CostChange_append_only_delete` BEFORE DELETE ON `CostChange` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CostChange is append-only: DELETE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `ProofOfDelivery_append_only_update`//
CREATE TRIGGER `ProofOfDelivery_append_only_update` BEFORE UPDATE ON `ProofOfDelivery` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ProofOfDelivery is append-only: UPDATE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `ProofOfDelivery_append_only_delete`//
CREATE TRIGGER `ProofOfDelivery_append_only_delete` BEFORE DELETE ON `ProofOfDelivery` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ProofOfDelivery is append-only: DELETE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `ConsentEvent_append_only_update`//
CREATE TRIGGER `ConsentEvent_append_only_update` BEFORE UPDATE ON `ConsentEvent` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ConsentEvent is append-only: UPDATE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `ConsentEvent_append_only_delete`//
CREATE TRIGGER `ConsentEvent_append_only_delete` BEFORE DELETE ON `ConsentEvent` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ConsentEvent is append-only: DELETE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `ReturnStatusEvent_append_only_update`//
CREATE TRIGGER `ReturnStatusEvent_append_only_update` BEFORE UPDATE ON `ReturnStatusEvent` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ReturnStatusEvent is append-only: UPDATE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `ReturnStatusEvent_append_only_delete`//
CREATE TRIGGER `ReturnStatusEvent_append_only_delete` BEFORE DELETE ON `ReturnStatusEvent` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ReturnStatusEvent is append-only: DELETE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `LoyaltyTransaction_append_only_update`//
CREATE TRIGGER `LoyaltyTransaction_append_only_update` BEFORE UPDATE ON `LoyaltyTransaction` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'LoyaltyTransaction is append-only: UPDATE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `LoyaltyTransaction_append_only_delete`//
CREATE TRIGGER `LoyaltyTransaction_append_only_delete` BEFORE DELETE ON `LoyaltyTransaction` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'LoyaltyTransaction is append-only: DELETE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `SupportMessage_append_only_update`//
CREATE TRIGGER `SupportMessage_append_only_update` BEFORE UPDATE ON `SupportMessage` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'SupportMessage is append-only: UPDATE refused';
  END IF;
END//

DROP TRIGGER IF EXISTS `SupportMessage_append_only_delete`//
CREATE TRIGGER `SupportMessage_append_only_delete` BEFORE DELETE ON `SupportMessage` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'SupportMessage is append-only: DELETE refused';
  END IF;
END//

-- 3. Quantity caps (split shipments as amended by 20261222100000, item returns): the services check the same rules
-- under the order row lock; these are the backstop. The insert and update triggers of a table hold the same body,
-- except that an update claiming no more units than before is not re-checked.

DROP TRIGGER IF EXISTS `ShipmentItem_within_order_insert`//
CREATE TRIGGER `ShipmentItem_within_order_insert` BEFORE INSERT ON `ShipmentItem` FOR EACH ROW
guard: BEGIN
  DECLARE v_ordered INT;
  DECLARE v_allocated INT;
  DECLARE v_refunded INT;
  DECLARE v_message VARCHAR(255);
  IF @@SESSION.foreign_key_checks = 0 THEN
    LEAVE guard;
  END IF;
  SET v_ordered = (
    SELECT oi.`quantity` FROM `OrderItem` oi JOIN `Shipment` s ON s.`orderId` = oi.`orderId`
    WHERE oi.`id` = NEW.`orderItemId` AND s.`id` = NEW.`shipmentId`
  );
  IF v_ordered IS NULL THEN
    SET v_message = LEFT(CONCAT('ShipmentItem: order line ', NEW.`orderItemId`, ' is not on the order of shipment ',
      NEW.`shipmentId`), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_message;
  END IF;
  SET v_allocated = (
    SELECT COALESCE(SUM(si.`quantity`), 0) FROM `ShipmentItem` si JOIN `Shipment` s ON s.`id` = si.`shipmentId`
    WHERE si.`orderItemId` = NEW.`orderItemId` AND s.`status` NOT IN ('CANCELLED', 'RETURNED') AND si.`id` <> NEW.`id`
  );
  SET v_refunded = (
    SELECT COALESCE(SUM(rl.`quantity`), 0) FROM `RefundLine` rl JOIN `Refund` r ON r.`id` = rl.`refundId`
    WHERE rl.`orderItemId` = NEW.`orderItemId` AND r.`status` <> 'FAILED' AND r.`returnRequestId` IS NULL
  );
  IF v_allocated + v_refunded + NEW.`quantity` > v_ordered THEN
    SET v_message = LEFT(CONCAT('ShipmentItem: ', v_allocated + v_refunded + NEW.`quantity`, ' units of order line ',
      NEW.`orderItemId`, ' would be in shipments or refunded, ', v_ordered, ' ordered'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_message;
  END IF;
END//

DROP TRIGGER IF EXISTS `ShipmentItem_within_order_update`//
CREATE TRIGGER `ShipmentItem_within_order_update` BEFORE UPDATE ON `ShipmentItem` FOR EACH ROW
guard: BEGIN
  DECLARE v_ordered INT;
  DECLARE v_allocated INT;
  DECLARE v_refunded INT;
  DECLARE v_message VARCHAR(255);
  IF @@SESSION.foreign_key_checks = 0 THEN
    LEAVE guard;
  END IF;
  SET v_ordered = (
    SELECT oi.`quantity` FROM `OrderItem` oi JOIN `Shipment` s ON s.`orderId` = oi.`orderId`
    WHERE oi.`id` = NEW.`orderItemId` AND s.`id` = NEW.`shipmentId`
  );
  IF v_ordered IS NULL THEN
    SET v_message = LEFT(CONCAT('ShipmentItem: order line ', NEW.`orderItemId`, ' is not on the order of shipment ',
      NEW.`shipmentId`), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_message;
  END IF;
  SET v_allocated = (
    SELECT COALESCE(SUM(si.`quantity`), 0) FROM `ShipmentItem` si JOIN `Shipment` s ON s.`id` = si.`shipmentId`
    WHERE si.`orderItemId` = NEW.`orderItemId` AND s.`status` NOT IN ('CANCELLED', 'RETURNED') AND si.`id` <> NEW.`id`
  );
  SET v_refunded = (
    SELECT COALESCE(SUM(rl.`quantity`), 0) FROM `RefundLine` rl JOIN `Refund` r ON r.`id` = rl.`refundId`
    WHERE rl.`orderItemId` = NEW.`orderItemId` AND r.`status` <> 'FAILED' AND r.`returnRequestId` IS NULL
  );
  IF v_allocated + v_refunded + NEW.`quantity` > v_ordered THEN
    SET v_message = LEFT(CONCAT('ShipmentItem: ', v_allocated + v_refunded + NEW.`quantity`, ' units of order line ',
      NEW.`orderItemId`, ' would be in shipments or refunded, ', v_ordered, ' ordered'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_message;
  END IF;
END//

-- The order line's row is locked so concurrent claims queue (PostgreSQL: FOR UPDATE OF the order line).
DROP TRIGGER IF EXISTS `ReturnLine_within_delivered_insert`//
CREATE TRIGGER `ReturnLine_within_delivered_insert` BEFORE INSERT ON `ReturnLine` FOR EACH ROW
guard: BEGIN
  DECLARE v_order_id VARCHAR(191);
  DECLARE v_lines INT;
  DECLARE v_delivered INT;
  DECLARE v_refunded INT;
  DECLARE v_claimed INT;
  DECLARE v_message VARCHAR(255);
  IF @@SESSION.foreign_key_checks = 0 THEN
    LEAVE guard;
  END IF;
  SET v_order_id = (SELECT r.`orderId` FROM `ReturnRequest` r WHERE r.`id` = NEW.`returnRequestId`);
  SELECT COUNT(*) INTO v_lines FROM `OrderItem` oi
  WHERE oi.`id` = NEW.`orderItemId` AND oi.`orderId` = v_order_id
  FOR UPDATE;
  IF v_lines = 0 THEN
    SET v_message = LEFT(CONCAT('ReturnLine: order line ', NEW.`orderItemId`, ' is not on the order of return request ',
      NEW.`returnRequestId`), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_message;
  END IF;
  SET v_delivered = (
    SELECT COALESCE(SUM(si.`quantity`), 0) FROM `ShipmentItem` si JOIN `Shipment` s ON s.`id` = si.`shipmentId`
    WHERE si.`orderItemId` = NEW.`orderItemId` AND s.`status` = 'DELIVERED'
  );
  SET v_refunded = (
    SELECT COALESCE(SUM(rl.`quantity`), 0) FROM `RefundLine` rl JOIN `Refund` f ON f.`id` = rl.`refundId`
    WHERE rl.`orderItemId` = NEW.`orderItemId` AND f.`returnRequestId` IS NULL AND f.`status` <> 'FAILED'
  );
  SET v_claimed = (
    SELECT COALESCE(SUM(COALESCE(l.`receivedQuantity`, l.`quantity`)), 0)
    FROM `ReturnLine` l JOIN `ReturnRequest` r ON r.`id` = l.`returnRequestId`
    WHERE l.`orderItemId` = NEW.`orderItemId` AND l.`id` <> NEW.`id` AND r.`status` NOT IN ('REJECTED', 'CANCELLED')
  );
  IF v_claimed + v_refunded + COALESCE(NEW.`receivedQuantity`, NEW.`quantity`) > v_delivered THEN
    SET v_message = LEFT(CONCAT('ReturnLine: ', v_claimed + v_refunded + COALESCE(NEW.`receivedQuantity`, NEW.`quantity`),
      ' units of order line ', NEW.`orderItemId`, ' would be returned or refunded, ', v_delivered, ' delivered'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_message;
  END IF;
END//

DROP TRIGGER IF EXISTS `ReturnLine_within_delivered_update`//
CREATE TRIGGER `ReturnLine_within_delivered_update` BEFORE UPDATE ON `ReturnLine` FOR EACH ROW
guard: BEGIN
  DECLARE v_order_id VARCHAR(191);
  DECLARE v_lines INT;
  DECLARE v_delivered INT;
  DECLARE v_refunded INT;
  DECLARE v_claimed INT;
  DECLARE v_message VARCHAR(255);
  IF @@SESSION.foreign_key_checks = 0 THEN
    LEAVE guard;
  END IF;
  -- A later refund must not block receiving or inspecting a return that claims no more units than before.
  IF NEW.`orderItemId` = OLD.`orderItemId`
     AND COALESCE(NEW.`receivedQuantity`, NEW.`quantity`) <= COALESCE(OLD.`receivedQuantity`, OLD.`quantity`) THEN
    LEAVE guard;
  END IF;
  SET v_order_id = (SELECT r.`orderId` FROM `ReturnRequest` r WHERE r.`id` = NEW.`returnRequestId`);
  SELECT COUNT(*) INTO v_lines FROM `OrderItem` oi
  WHERE oi.`id` = NEW.`orderItemId` AND oi.`orderId` = v_order_id
  FOR UPDATE;
  IF v_lines = 0 THEN
    SET v_message = LEFT(CONCAT('ReturnLine: order line ', NEW.`orderItemId`, ' is not on the order of return request ',
      NEW.`returnRequestId`), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_message;
  END IF;
  SET v_delivered = (
    SELECT COALESCE(SUM(si.`quantity`), 0) FROM `ShipmentItem` si JOIN `Shipment` s ON s.`id` = si.`shipmentId`
    WHERE si.`orderItemId` = NEW.`orderItemId` AND s.`status` = 'DELIVERED'
  );
  SET v_refunded = (
    SELECT COALESCE(SUM(rl.`quantity`), 0) FROM `RefundLine` rl JOIN `Refund` f ON f.`id` = rl.`refundId`
    WHERE rl.`orderItemId` = NEW.`orderItemId` AND f.`returnRequestId` IS NULL AND f.`status` <> 'FAILED'
  );
  SET v_claimed = (
    SELECT COALESCE(SUM(COALESCE(l.`receivedQuantity`, l.`quantity`)), 0)
    FROM `ReturnLine` l JOIN `ReturnRequest` r ON r.`id` = l.`returnRequestId`
    WHERE l.`orderItemId` = NEW.`orderItemId` AND l.`id` <> NEW.`id` AND r.`status` NOT IN ('REJECTED', 'CANCELLED')
  );
  IF v_claimed + v_refunded + COALESCE(NEW.`receivedQuantity`, NEW.`quantity`) > v_delivered THEN
    SET v_message = LEFT(CONCAT('ReturnLine: ', v_claimed + v_refunded + COALESCE(NEW.`receivedQuantity`, NEW.`quantity`),
      ' units of order line ', NEW.`orderItemId`, ' would be returned or refunded, ', v_delivered, ' delivered'), 128);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_message;
  END IF;
END//

-- 4. A return names its customer unless it is of a walk-in counter sale without an account (P11-O.1). PostgreSQL
-- checks updates of userId or orderId; here an update that changes either.

DROP TRIGGER IF EXISTS `ReturnRequest_customer_insert`//
CREATE TRIGGER `ReturnRequest_customer_insert` BEFORE INSERT ON `ReturnRequest` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1 AND NEW.`userId` IS NULL AND NOT EXISTS (
    SELECT 1 FROM `Order` o WHERE o.`id` = NEW.`orderId` AND o.`paymentMethod` = 'IN_STORE' AND o.`userId` IS NULL
  ) THEN
    SIGNAL SQLSTATE '23514' SET MESSAGE_TEXT =
      'A return names its customer unless it is of a walk-in counter sale without an account';
  END IF;
END//

DROP TRIGGER IF EXISTS `ReturnRequest_customer_update`//
CREATE TRIGGER `ReturnRequest_customer_update` BEFORE UPDATE ON `ReturnRequest` FOR EACH ROW
BEGIN
  IF @@SESSION.foreign_key_checks = 1
     AND NOT (NEW.`userId` <=> OLD.`userId` AND NEW.`orderId` <=> OLD.`orderId`)
     AND NEW.`userId` IS NULL AND NOT EXISTS (
       SELECT 1 FROM `Order` o WHERE o.`id` = NEW.`orderId` AND o.`paymentMethod` = 'IN_STORE' AND o.`userId` IS NULL
     ) THEN
    SIGNAL SQLSTATE '23514' SET MESSAGE_TEXT =
      'A return names its customer unless it is of a walk-in counter sale without an account';
  END IF;
END//

-- 5. Banner_link_check (20261217100000_content_seo): a banner links to one page at most. MySQL refuses it as a CHECK
-- because its link columns are written by ON DELETE SET NULL foreign keys; such a cascade only clears a link, and
-- fires no trigger.

DROP TRIGGER IF EXISTS `Banner_link_check_insert`//
CREATE TRIGGER `Banner_link_check_insert` BEFORE INSERT ON `Banner` FOR EACH ROW
BEGIN
  IF (NEW.`linkProductId` IS NOT NULL) + (NEW.`linkCategoryId` IS NOT NULL) + (NEW.`linkCollectionId` IS NOT NULL)
     + (NEW.`linkPath` IS NOT NULL) + (NEW.`linkUrl` IS NOT NULL) > 1 THEN
    SIGNAL SQLSTATE '23514' SET MESSAGE_TEXT =
      'Check constraint "Banner_link_check" is violated: a banner links to one page at most';
  END IF;
END//

DROP TRIGGER IF EXISTS `Banner_link_check_update`//
CREATE TRIGGER `Banner_link_check_update` BEFORE UPDATE ON `Banner` FOR EACH ROW
BEGIN
  IF (NEW.`linkProductId` IS NOT NULL) + (NEW.`linkCategoryId` IS NOT NULL) + (NEW.`linkCollectionId` IS NOT NULL)
     + (NEW.`linkPath` IS NOT NULL) + (NEW.`linkUrl` IS NOT NULL) > 1 THEN
    SIGNAL SQLSTATE '23514' SET MESSAGE_TEXT =
      'Check constraint "Banner_link_check" is violated: a banner links to one page at most';
  END IF;
END//

DELIMITER ;
