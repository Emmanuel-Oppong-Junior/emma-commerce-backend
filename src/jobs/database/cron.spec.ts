import { MAINTENANCE_SCHEDULES, MaintenanceJob } from '../../worker/maintenance-jobs';
import { cronMatches, nextCronTime, parseCron } from './cron';

const at = (iso: string) => new Date(iso);

/** The next `count` times the pattern fires after `after`. */
function nextTimes(pattern: string, after: string, count = 3): string[] {
  const cron = parseCron(pattern);
  const times: string[] = [];
  let from = at(after);
  for (let i = 0; i < count; i += 1) {
    from = nextCronTime(cron, from);
    times.push(from.toISOString());
  }
  return times;
}

/** The first minute after `after` that cronMatches accepts, found by walking minute by minute. */
function bruteForceNext(pattern: string, after: Date): Date {
  const cron = parseCron(pattern);
  let time = Math.floor(after.getTime() / 60_000) * 60_000 + 60_000;
  while (!cronMatches(cron, new Date(time))) time += 60_000;
  return new Date(time);
}

describe('cron matcher', () => {
  describe('every maintenance schedule (src/worker/maintenance-jobs.ts)', () => {
    // A Thursday morning, 10:07:30 UTC.
    const after = '2026-12-24T10:07:30.000Z';
    const expected: Record<MaintenanceJob, string[]> = {
      [MaintenanceJob.ExpireAbandonedOrders]: ['2026-12-24T11:00', '2026-12-24T12:00', '2026-12-24T13:00'],
      [MaintenanceJob.SweepPayments]: ['2026-12-24T10:10', '2026-12-24T10:15', '2026-12-24T10:20'],
      [MaintenanceJob.DiffPreviousDayPayments]: ['2026-12-25T01:30', '2026-12-26T01:30', '2026-12-27T01:30'],
      [MaintenanceJob.ReconcileStock]: ['2026-12-25T02:30', '2026-12-26T02:30', '2026-12-27T02:30'],
      [MaintenanceJob.SendLowStockDigest]: ['2026-12-24T12:00', '2026-12-24T15:00', '2026-12-24T18:00'],
      [MaintenanceJob.WriteOffExpiredLots]: ['2026-12-24T11:05', '2026-12-24T12:05', '2026-12-24T13:05'],
      [MaintenanceJob.PurgeNotifications]: ['2026-12-25T03:15', '2026-12-26T03:15', '2026-12-27T03:15'],
      [MaintenanceJob.RemindAbandonedCarts]: ['2026-12-24T10:20', '2026-12-24T11:20', '2026-12-24T12:20'],
      [MaintenanceJob.PurgeGuestCarts]: ['2026-12-25T03:45', '2026-12-26T03:45', '2026-12-27T03:45'],
      [MaintenanceJob.ExpireLoyaltyPoints]: ['2026-12-25T00:50', '2026-12-26T00:50', '2026-12-27T00:50'],
      [MaintenanceJob.PurgeImports]: ['2026-12-25T04:25', '2026-12-26T04:25', '2026-12-27T04:25'],
      [MaintenanceJob.RollupAnalytics]: ['2026-12-24T10:15', '2026-12-24T10:30', '2026-12-24T10:45'],
      [MaintenanceJob.PurgeExpiredState]: ['2026-12-24T10:40', '2026-12-24T11:40', '2026-12-24T12:40'],
    };

    it.each(Object.values(MaintenanceJob))('%s fires at its cadence in UTC', (job) => {
      const { pattern, tz } = MAINTENANCE_SCHEDULES[job];

      expect(tz).toBe('UTC');
      expect(nextTimes(pattern, after)).toEqual(expected[job].map((time) => `${time}:00.000Z`));
    });

    it.each(Object.values(MaintenanceJob))('%s agrees with a minute-by-minute walk across a year end', (job) => {
      const { pattern } = MAINTENANCE_SCHEDULES[job];
      for (let hour = 0; hour < 72; hour += 1) {
        for (const minute of [0, 7, 29, 59]) {
          const from = new Date(Date.UTC(2026, 11, 30, hour, minute, 30));
          expect(nextCronTime(parseCron(pattern), from)).toEqual(bruteForceNext(pattern, from));
        }
      }
    });

    it('keeps the low-stock digest inside 06:00-21:00 and rolls over to the next morning', () => {
      expect(nextTimes('0 6-21/3 * * *', '2026-12-31T21:00:00.000Z', 2)).toEqual([
        '2027-01-01T06:00:00.000Z',
        '2027-01-01T09:00:00.000Z',
      ]);
    });

    it('rolls a quarter-hour rollup over midnight and the year end', () => {
      expect(nextTimes('*/15 * * * *', '2026-12-31T23:50:00.000Z', 2)).toEqual([
        '2027-01-01T00:00:00.000Z',
        '2027-01-01T00:15:00.000Z',
      ]);
    });
  });

  describe('nextCronTime', () => {
    it('is strictly after the given time, even on a matching minute', () => {
      expect(nextTimes('0 * * * *', '2026-12-24T11:00:00.000Z', 1)).toEqual(['2026-12-24T12:00:00.000Z']);
      expect(nextTimes('* * * * *', '2026-12-24T11:00:59.999Z', 1)).toEqual(['2026-12-24T11:01:00.000Z']);
    });

    it('finds a leap day years ahead', () => {
      expect(nextTimes('0 0 29 2 *', '2026-03-01T00:00:00.000Z', 1)).toEqual(['2028-02-29T00:00:00.000Z']);
    });

    it('throws for a pattern that never fires', () => {
      expect(() => nextCronTime(parseCron('0 0 31 2 *'), at('2026-01-01T00:00:00Z'))).toThrow(
        'Cron pattern "0 0 31 2 *" never fires',
      );
    });
  });

  describe('parseCron', () => {
    it('reads lists, ranges, steps and a number with a step', () => {
      const cron = parseCron('1,15,30-32/2 */6 5/10 1-3 *');

      expect([...cron.minutes]).toEqual([1, 15, 30, 32]);
      expect([...cron.hours]).toEqual([0, 6, 12, 18]);
      expect([...cron.daysOfMonth]).toEqual([5, 15, 25]);
      expect([...cron.months]).toEqual([1, 2, 3]);
      expect(cron.daysOfWeek.size).toBe(7);
    });

    it('reads 7 as Sunday', () => {
      expect([...parseCron('0 9 * * 7').daysOfWeek]).toEqual([0]);
      // 2026-12-27 is a Sunday.
      expect(nextTimes('0 9 * * 7', '2026-12-24T10:00:00.000Z', 1)).toEqual(['2026-12-27T09:00:00.000Z']);
    });

    it('fires on a day matching either day field when both are restricted, as cron does', () => {
      // The 13th, or a Friday: 2026-12-25 is a Friday.
      expect(nextTimes('0 0 13 * 5', '2026-12-24T00:00:00.000Z', 3)).toEqual([
        '2026-12-25T00:00:00.000Z',
        '2027-01-01T00:00:00.000Z',
        '2027-01-08T00:00:00.000Z',
      ]);
    });

    it('needs both day fields when one starts with a star', () => {
      // Odd days of the month that are also Mondays: 2027-01-11 is a Monday.
      expect(nextTimes('0 0 */2 * 1', '2026-12-24T00:00:00.000Z', 1)).toEqual(['2027-01-11T00:00:00.000Z']);
    });

    it('accepts surrounding and repeated whitespace', () => {
      expect(nextTimes('  */5   *  * * *  ', '2026-12-24T10:07:30.000Z', 1)).toEqual(['2026-12-24T10:10:00.000Z']);
    });

    it.each([
      ['* * * *', 'must have 5 fields'],
      ['* * * * * *', 'must have 5 fields'],
      ['60 * * * *', '"60" is outside 0-59 in the minute field'],
      ['* 24 * * *', '"24" is outside 0-23 in the hour field'],
      ['* * 0 * *', '"0" is outside 1-31 in the day of month field'],
      ['* * * 13 *', '"13" is outside 1-12 in the month field'],
      ['* * * * 8', '"8" is outside 0-7 in the day of week field'],
      ['*/0 * * * *', '"*/0" is outside 0-59 in the minute field'],
      ['5-1 * * * *', '"5-1" is outside 0-59 in the minute field'],
      ['a * * * *', 'cannot read "a" in the minute field'],
      ['1,,2 * * * *', 'cannot read "" in the minute field'],
      ['MON * * * *', 'cannot read "MON" in the minute field'],
    ])('refuses %j', (pattern, message) => {
      expect(() => parseCron(pattern)).toThrow(message);
    });
  });
});
