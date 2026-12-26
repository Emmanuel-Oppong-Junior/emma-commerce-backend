-- The shared short-lived state (P12-R.2, ADR-0019 rule 4) for hosts without Redis: session revocations, step-up
-- verifications, SMS and delivery codes, attempt and velocity counters, alert and sent markers. With
-- STATE_BACKEND=redis the table stays empty. Nothing PostgreSQL-only, as the MySQL schema is generated from the same
-- model.

-- CreateTable
CREATE TABLE "StateEntry" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "StateEntry_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "StateEntry_expiresAt_idx" ON "StateEntry"("expiresAt");
