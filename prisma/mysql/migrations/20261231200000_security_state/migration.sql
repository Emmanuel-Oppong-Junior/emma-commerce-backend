-- The shared short-lived state (P12-R.2, ADR-0019 rule 4) for hosts without Redis, as in the PostgreSQL migration of
-- the same name. utf8mb4_bin like every table of the baseline: keys compare exactly. A key holds at most 191
-- characters, which StateEntriesRepository enforces (INSERT IGNORE would cut a longer one short).

-- CreateTable
CREATE TABLE `StateEntry` (
    `key` VARCHAR(191) NOT NULL,
    `value` TEXT NOT NULL,
    `expiresAt` DATETIME(3) NULL,

    INDEX `StateEntry_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
