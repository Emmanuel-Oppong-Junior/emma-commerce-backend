import { fakeStateEntries } from '../../../test/helpers/state-entries.fake';
import { DatabaseExpiringKeys } from '../../shared-state/database/database-expiring-keys';
import { ExpiringKeys } from '../../shared-state/expiring-keys';
import { AnalyticsCounter, AnalyticsCounters, COUNTER_TTL_MS, counterKey } from './analytics-counters';

const DAY = Date.parse('2026-12-29T00:00:00.000Z');
const HOUR = 60 * 60 * 1000;

describe('AnalyticsCounters (P8-A funnel)', () => {
  const build = (keys?: ExpiringKeys) => {
    const entries = fakeStateEntries();
    const logger = { error: jest.fn() };
    const counters = new AnalyticsCounters(keys ?? new DatabaseExpiringKeys(entries), logger as never);
    return { entries, logger, counters };
  };

  beforeEach(() => jest.useFakeTimers({ now: DAY + 9 * HOUR }));
  afterEach(() => jest.useRealTimers());

  it('counts per UTC day in a shared key kept 400 days, and reads null for a day never counted', async () => {
    const { entries, counters } = build();

    await counters.increment(AnalyticsCounter.CheckoutQuotes);
    await counters.increment(AnalyticsCounter.CheckoutQuotes);
    await counters.increment(AnalyticsCounter.CartsStarted, new Date(DAY - HOUR));

    const today = new Date(DAY);
    const yesterday = new Date(DAY - 24 * HOUR);
    await expect(counters.read(AnalyticsCounter.CheckoutQuotes, [yesterday, today])).resolves.toEqual([null, 2]);
    await expect(counters.read(AnalyticsCounter.CartsStarted, [yesterday, today])).resolves.toEqual([1, null]);
    expect(entries.rows.get(counterKey(AnalyticsCounter.CheckoutQuotes, today))).toEqual({
      value: '2',
      expiresAt: new Date(DAY + 9 * HOUR + COUNTER_TTL_MS),
    });
    expect(counterKey(AnalyticsCounter.CheckoutQuotes, today)).toBe('analytics:checkout_quotes:2026-12-29');
  });

  it('logs and skips an increment that fails, so the cart or checkout goes on', async () => {
    const failing = { increment: jest.fn().mockRejectedValue(new Error('connection refused')) };
    const { counters, logger } = build(failing as unknown as ExpiringKeys);

    await expect(counters.increment(AnalyticsCounter.CartsStarted)).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Analytics counter carts_started not counted'),
      undefined,
      'AnalyticsCounters',
    );
  });
});
