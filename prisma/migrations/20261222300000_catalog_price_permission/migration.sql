-- P10-S.3 (UAT-052): setting or changing a price needs catalog.price.write, held by the Owner and Manager system roles
-- only; the Inventory clerk keeps catalog.product.write for everything else. Re-runnable: appended only where missing.
UPDATE "StaffRole" SET "permissions" = array_append("permissions", 'catalog.price.write'), "updatedAt" = CURRENT_TIMESTAMP
WHERE "isSystem" AND "key" IN ('OWNER', 'MANAGER') AND NOT ('catalog.price.write' = ANY ("permissions"));
