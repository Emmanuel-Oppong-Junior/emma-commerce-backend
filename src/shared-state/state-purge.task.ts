import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionLocks } from '../prisma/dialects/transaction-locks';
import { LoggerService } from '../commons/logger.service';
import { StateEntriesRepository } from './database/state-entries.repository';

export const STATE_PURGE_LOCK_KEY = 70_412_011;
// Rows per transaction, so a purge never holds many row locks at once.
export const STATE_PURGE_BATCH = 1_000;
const CONTEXT = 'StatePurgeTask';

/**
 * Repeatable job (hourly): deletes expired StateEntry rows (STATE_BACKEND=database; with Redis the table is empty).
 * Readers already treat them as absent; this only keeps the table small. Each batch takes the lock, so two runs never
 * delete side by side; the run that finds it taken stops. A batch can delete fewer rows than it found (a step wrote
 * some meanwhile), so only an empty batch ends the run.
 */
@Injectable()
export class StatePurgeTask {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entries: StateEntriesRepository,
    private readonly logger: LoggerService,
  ) {}

  async purge(now = new Date()): Promise<number | null> {
    let purged = 0;
    for (;;) {
      const deleted = await this.prisma.$transaction(async (tx) => {
        if (!(await TransactionLocks.tryLock(tx, { id: STATE_PURGE_LOCK_KEY }))) return null;
        return this.entries.purgeExpired(tx, now, STATE_PURGE_BATCH);
      });
      if (deleted === null && purged === 0) {
        this.logger.log('Skipped: another instance is already purging expired state', CONTEXT);
        return null;
      }
      if (!deleted) break;
      purged += deleted;
    }
    this.logger.log(`Expired state purged | entries: ${purged}`, CONTEXT);
    return purged;
  }
}
