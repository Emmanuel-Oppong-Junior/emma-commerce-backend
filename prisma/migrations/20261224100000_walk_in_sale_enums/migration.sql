-- P10-W.1 (UAT-046): walk-in sales at the shop counter. New enum values only: Postgres cannot use a value added in the
-- same transaction, so the constraints that name them are in the next migration.
ALTER TYPE "PaymentProvider" ADD VALUE IF NOT EXISTS 'IN_STORE';
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'IN_STORE';
