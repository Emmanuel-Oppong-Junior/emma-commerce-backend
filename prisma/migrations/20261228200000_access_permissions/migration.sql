-- P11-S.4 (Decision D3). Re-runnable: permissions are appended only where missing.

-- UAT-117: the loyalty rates are an Owner decision (Managers keep loyalty.manage for adjusting points).
UPDATE "StaffRole" SET "permissions" = array_append("permissions", 'loyalty.settings.manage'), "updatedAt" = CURRENT_TIMESTAMP
WHERE "isSystem" AND "key" = 'OWNER' AND NOT ('loyalty.settings.manage' = ANY ("permissions"));

-- UAT-105: reading, receiving and inspecting returns is return.receive. Every role that could do it through
-- return.manage keeps it (Manager, Support, custom roles); the Inventory clerk gains it.
UPDATE "StaffRole" SET "permissions" = array_append("permissions", 'return.receive'), "updatedAt" = CURRENT_TIMESTAMP
WHERE (('return.manage' = ANY ("permissions")) OR ("isSystem" AND "key" IN ('OWNER', 'INVENTORY_CLERK')))
  AND NOT ('return.receive' = ANY ("permissions"));

-- UAT-123: a custom role holding an Owner-only permission must require two-factor authentication.
UPDATE "StaffRole" SET "mfaRequired" = true, "updatedAt" = CURRENT_TIMESTAMP
WHERE NOT "isSystem" AND NOT "mfaRequired"
  AND "permissions" && ARRAY[
    'payment.settings.manage', 'loyalty.settings.manage', 'customer.data.export', 'staff.manage',
    'store.settings.manage', 'store.features.manage', 'jobs.manage', 'audit.view'
  ]::TEXT[];
