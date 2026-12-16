-- P10-K.3 (UAT-081): who is emailed when a payment dispute opens or a rider hands in less cash than collected: the new
-- payment.alerts permission, held by the Owner (every permission) and the Manager system role. Re-runnable: appended
-- only where missing.
UPDATE "StaffRole" SET "permissions" = array_append("permissions", 'payment.alerts'), "updatedAt" = CURRENT_TIMESTAMP
WHERE "isSystem" AND "key" IN ('OWNER', 'MANAGER') AND NOT ('payment.alerts' = ANY ("permissions"));
