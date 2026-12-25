export interface CronPattern {
  source: string;
  minutes: ReadonlySet<number>;
  hours: ReadonlySet<number>;
  daysOfMonth: ReadonlySet<number>;
  months: ReadonlySet<number>;
  daysOfWeek: ReadonlySet<number>;
  // Cron's rule: with both day fields restricted (neither starts with `*`), a day matching either one fires.
  dayMatchesEither: boolean;
}

interface FieldRange {
  name: string;
  min: number;
  max: number;
}

const FIELDS: readonly FieldRange[] = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12 },
  { name: 'day of week', min: 0, max: 7 },
];

const MINUTE_MS = 60_000;
// A pattern with no match this far ahead (31 February) never matches; 29 February recurs within 8 years.
const SEARCH_LIMIT_MS = 8 * 366 * 24 * 60 * MINUTE_MS;
const ITEM_PATTERN = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/;

// Each field: `*`, n or a-b, each with an optional /step (n/step runs to the maximum), comma-separated. 7 is Sunday.
export function parseCron(pattern: string): CronPattern {
  const fields = pattern.trim().split(/\s+/);
  if (fields.length !== FIELDS.length) {
    throw new Error(`Cron pattern "${pattern}" must have 5 fields: minute hour day-of-month month day-of-week`);
  }
  const [minutes, hours, daysOfMonth, months, daysOfWeek] = fields.map((field, index) =>
    parseField(field, FIELDS[index], pattern),
  );
  return {
    source: pattern,
    minutes,
    hours,
    daysOfMonth,
    months,
    daysOfWeek: new Set([...daysOfWeek].map((day) => day % 7)),
    dayMatchesEither: !fields[2].startsWith('*') && !fields[4].startsWith('*'),
  };
}

function parseField(field: string, range: FieldRange, pattern: string): Set<number> {
  const values = new Set<number>();
  for (const item of field.split(',')) {
    const match = ITEM_PATTERN.exec(item);
    if (!match) throw new Error(`Cron pattern "${pattern}": cannot read "${item}" in the ${range.name} field`);
    const [, all, start, end, step] = match;
    const from = all === '*' ? range.min : Number(start);
    const to = all === '*' ? range.max : end !== undefined ? Number(end) : step !== undefined ? range.max : from;
    const every = step === undefined ? 1 : Number(step);
    if (from < range.min || to > range.max || from > to || every < 1) {
      throw new Error(
        `Cron pattern "${pattern}": "${item}" is outside ${range.min}-${range.max} in the ${range.name} field`,
      );
    }
    for (let value = from; value <= to; value += every) values.add(value);
  }
  return values;
}

export function cronMatches(cron: CronPattern, time: Date): boolean {
  return (
    cron.minutes.has(time.getUTCMinutes()) &&
    cron.hours.has(time.getUTCHours()) &&
    cron.months.has(time.getUTCMonth() + 1) &&
    dayMatches(cron, time)
  );
}

function dayMatches(cron: CronPattern, time: Date): boolean {
  const dayOfMonth = cron.daysOfMonth.has(time.getUTCDate());
  const dayOfWeek = cron.daysOfWeek.has(time.getUTCDay());
  return cron.dayMatchesEither ? dayOfMonth || dayOfWeek : dayOfMonth && dayOfWeek;
}

// Strictly after `after`; skips a whole month, day or hour that cannot match, so a search is a few thousand steps.
export function nextCronTime(cron: CronPattern, after: Date): Date {
  let time = Math.floor(after.getTime() / MINUTE_MS) * MINUTE_MS + MINUTE_MS;
  const limit = after.getTime() + SEARCH_LIMIT_MS;
  while (time <= limit) {
    const at = new Date(time);
    const [year, month, day, hour] = [at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate(), at.getUTCHours()];
    if (!cron.months.has(month + 1)) time = Date.UTC(year, month + 1, 1);
    else if (!dayMatches(cron, at)) time = Date.UTC(year, month, day + 1);
    else if (!cron.hours.has(hour)) time = Date.UTC(year, month, day, hour + 1);
    else if (!cron.minutes.has(at.getUTCMinutes())) time += MINUTE_MS;
    else return at;
  }
  throw new Error(`Cron pattern "${cron.source}" never fires: no matching minute within 8 years`);
}
