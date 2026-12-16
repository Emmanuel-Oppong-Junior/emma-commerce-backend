import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LoggerService } from '../commons/logger.service';
import { OutboxService } from '../outbox/outbox.service';
import { StoreFeaturesService } from '../store-features/store-features.service';
import { LoyaltyLedger } from './loyalty-ledger.service';
import { EXPIRY_REMINDER_DAYS, EXPIRY_REMINDER_GAP_DAYS, expiryReminders } from './loyalty-rules';

export const LOYALTY_EXPIRY_LOCK_KEY = 70_412_010;
/** Customers handled per run; the rest wait for the next run. */
export const LOYALTY_EXPIRY_BATCH = 500;
/** Lots read for reminders per run (oldest customer ids first); the rest wait for the next run. */
const REMINDER_LOT_BATCH = 5_000;
const MAX_RUN_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const CONTEXT = 'LoyaltyExpiryTask';

/**
 * Repeatable job (daily): records an EXPIRE for every lot past its expiry with points left, one customer per
 * transaction under their account lock. Spending and refunds expire a customer's due lots themselves first, so this
 * only catches up the balances nobody touched. Then reminds customers of points expiring within
 * EXPIRY_REMINDER_DAYS (P10-K.3). An advisory lock keeps overlapping runs out.
 */
@Injectable()
export class LoyaltyExpiryTask {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LoyaltyLedger,
    private readonly logger: LoggerService,
    private readonly outbox: OutboxService,
    private readonly features: StoreFeaturesService,
  ) {}

  async expire(now = new Date()): Promise<number | null> {
    const expired = await this.prisma.$transaction(
      async (lockTx) => {
        const [{ locked }] = await lockTx.$queryRaw<
          { locked: boolean }[]
        >`SELECT pg_try_advisory_xact_lock(${LOYALTY_EXPIRY_LOCK_KEY}::bigint) AS locked`;
        if (!locked) return null;
        const due = await this.prisma.loyaltyLot.findMany({
          where: { expiresAt: { lte: now }, remaining: { gt: 0 } },
          distinct: ['userId'],
          select: { userId: true },
          orderBy: { userId: 'asc' },
          take: LOYALTY_EXPIRY_BATCH,
        });
        for (const { userId } of due) {
          await this.prisma.$transaction(async (tx) => {
            await this.ledger.lockAccount(tx, userId);
            await this.ledger.expireDue(tx, userId, now);
          });
        }
        await this.remindExpiring(now);
        return due.length;
      },
      { timeout: MAX_RUN_MS },
    );
    if (expired === null) {
      this.logger.log('Skipped: another instance is already expiring loyalty points', CONTEXT);
      return null;
    }
    this.logger.log(`Loyalty points expired | customers: ${expired}`, CONTEXT);
    return expired;
  }

  /**
   * Marks each customer's lots expiring soon as reminded and records `loyalty.points_expiring.v1` in the same
   * transaction (the worker emails and adds a feed entry). Nothing while the loyalty programme is switched off.
   */
  async remindExpiring(now: Date): Promise<number> {
    if (!(await this.features.isEnabled('LOYALTY'))) return 0;
    const lots = await this.prisma.loyaltyLot.findMany({
      where: {
        remaining: { gt: 0 },
        expiresAt: { gt: now, lte: new Date(now.getTime() + EXPIRY_REMINDER_DAYS * DAY_MS) },
        expiryReminderSentAt: null,
        account: { user: { isActive: true } },
      },
      select: { id: true, userId: true, remaining: true, expiresAt: true },
      orderBy: [{ userId: 'asc' }, { expiresAt: 'asc' }],
      take: REMINDER_LOT_BATCH,
    });
    if (lots.length === 0) return 0;
    const recent = await this.prisma.loyaltyLot.findMany({
      where: {
        userId: { in: [...new Set(lots.map((lot) => lot.userId))] },
        expiryReminderSentAt: { gt: new Date(now.getTime() - EXPIRY_REMINDER_GAP_DAYS * DAY_MS) },
      },
      distinct: ['userId'],
      select: { userId: true },
    });
    const reminders = expiryReminders(lots, new Set(recent.map((lot) => lot.userId)));
    let sent = 0;
    for (const reminder of reminders) {
      const recorded = await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.loyaltyLot.updateMany({
          where: { id: { in: reminder.lotIds }, expiryReminderSentAt: null },
          data: { expiryReminderSentAt: now },
        });
        if (count === 0) return false;
        await this.outbox.record(tx, {
          type: 'loyalty.points_expiring.v1',
          aggregateId: reminder.userId,
          payload: { userId: reminder.userId, points: reminder.points, expiresAt: reminder.expiresAt.toISOString() },
        });
        return true;
      });
      if (recorded) sent += 1;
    }
    this.logger.log(`Loyalty expiry reminders recorded | customers: ${sent}`, CONTEXT);
    return sent;
  }
}
