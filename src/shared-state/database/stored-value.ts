import { CounterKey } from '../expiring-keys';

/** What a StateEntry row holds for its key. */
export interface StoredValue {
  value: string;
  /** Null: never expires. */
  expiresAt: Date | null;
}

/** The live values of the keys a step locked; a key whose row expired (or was never written) is absent. */
export type LiveValues = ReadonlyMap<string, StoredValue>;

/** What an atomic step answers, and what each key it names holds afterwards (null deletes the key). */
export interface StateChange<T> {
  result: T;
  writes?: ReadonlyMap<string, StoredValue | null>;
}

export function isLive(expiresAt: Date | null, now: Date): boolean {
  return expiresAt === null || expiresAt.getTime() > now.getTime();
}

export function expiresAfter(now: Date, ms: number): Date {
  return new Date(now.getTime() + ms);
}

/** As PTTL: the ms until a live value expires; 0 when it never does or is gone. */
export function msLeft(stored: StoredValue | undefined, now: Date): number {
  return stored?.expiresAt ? Math.max(0, stored.expiresAt.getTime() - now.getTime()) : 0;
}

/** A counter's count, 0 when absent; a value that is no integer fails, as INCR does. */
export function counterOf(stored: StoredValue | undefined): number {
  if (!stored) return 0;
  const count = Number(stored.value);
  if (!Number.isSafeInteger(count)) throw new Error('A state counter holds a value that is not an integer');
  return count;
}

/** INCR, and a counter without an expiry gets its window from now (EXPIRE NX); no window: it never expires. */
export function incremented(current: StoredValue | undefined, now: Date, windowMs?: number): StoredValue {
  const expiresAt = current?.expiresAt ?? (windowMs ? expiresAfter(now, windowMs) : null);
  return { value: String(counterOf(current) + 1), expiresAt };
}

/** ExpiringKeys.increment as a step: each counter in turn, so a key named twice counts twice. */
export function incrementCounters(live: LiveValues, counters: readonly CounterKey[], now: Date): StateChange<number[]> {
  const values = new Map(live);
  const counts = counters.map(({ key, windowMs }) => {
    const next = incremented(values.get(key), now, windowMs);
    values.set(key, next);
    return Number(next.value);
  });
  return { result: counts, writes: new Map(counters.map(({ key }) => [key, values.get(key)!])) };
}
