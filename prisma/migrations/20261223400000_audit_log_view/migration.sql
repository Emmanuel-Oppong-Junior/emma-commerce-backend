-- P10-A.1 (UAT-010): staff read the audit log newest first, keyset-paged on (createdAt, id).
CREATE INDEX "AuditLog_createdAt_id_idx" ON "AuditLog"("createdAt", "id");

-- audit.view is held by the Owner only (the Owner holds every permission; the row is kept complete). Re-runnable.
UPDATE "StaffRole" SET "permissions" = array_append("permissions", 'audit.view'), "updatedAt" = CURRENT_TIMESTAMP
WHERE "isSystem" AND "key" = 'OWNER' AND NOT ('audit.view' = ANY ("permissions"));
