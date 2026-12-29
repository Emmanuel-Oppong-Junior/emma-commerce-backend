import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../commons/logger.service';
import { describeErrorForLog } from '../../commons/filters/error-classification';
import { ExpiringKeys } from '../../shared-state/expiring-keys';
import { dayKey, startOfUtcDay } from '../domain/report-range';

export enum AnalyticsCounter {
  CartsStarted = 'carts_started',
  CheckoutQuotes = 'checkout_quotes',
}

/** Long enough that a backfill of the last year still finds the counts; older days keep what the job copied. */
export const COUNTER_TTL_MS = 400 * 24 * 60 * 60 * 1000;
const CONTEXT = 'AnalyticsCounters';

export function counterKey(counter: AnalyticsCounter, day: Date): string {
  return `analytics:${counter}:${dayKey(day)}`;
}

/**
 * Per-day counts of checkout steps that leave no row behind (P8-A conversion funnel): a counter per UTC day in the
 * shared keys (Redis, or StateEntry rows with STATE_BACKEND=database), copied into AnalyticsDailySales by the rollup
 * job. An increment that fails is logged and skipped: losing one count of a funnel metric must never refuse a cart or a
 * checkout.
 */
@Injectable()
export class AnalyticsCounters {
  constructor(
    private readonly keys: ExpiringKeys,
    private readonly logger: LoggerService,
  ) {}

  async increment(counter: AnalyticsCounter, now = new Date()): Promise<void> {
    const key = counterKey(counter, startOfUtcDay(now));
    try {
      await this.keys.increment([{ key, windowMs: COUNTER_TTL_MS }]);
    } catch (error) {
      this.logger.error(`Analytics counter ${counter} not counted: ${describeErrorForLog(error)}`, undefined, CONTEXT);
    }
  }

  /** The counts of each day, null for a day with no counter left (none yet, or expired). */
  async read(counter: AnalyticsCounter, days: readonly Date[]): Promise<(number | null)[]> {
    const values = await this.keys.getMany(days.map((day) => counterKey(counter, day)));
    // eslint-disable-next-line no-restricted-syntax -- a count, not money
    return values.map((value) => (value === null ? null : Number.parseInt(value, 10)));
  }
}
