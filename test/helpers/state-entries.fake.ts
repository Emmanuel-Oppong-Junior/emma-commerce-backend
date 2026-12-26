import { StateEntriesRepository } from '../../src/shared-state/database/state-entries.repository';
import { isLive, LiveValues, StateChange, StoredValue } from '../../src/shared-state/database/stored-value';

export type FakeStateEntries = StateEntriesRepository & { rows: Map<string, StoredValue> };

/**
 * StateEntriesRepository in memory, for unit tests of the database stores: the same reads, writes and steps without SQL
 * (the repository's own spec and the e2e suite cover that). `rows` holds every row, expired or not.
 */
export function fakeStateEntries(): FakeStateEntries {
  const rows = new Map<string, StoredValue>();
  const liveOf = (keys: readonly string[], now: Date): Map<string, StoredValue> =>
    new Map(
      keys.flatMap((key): [string, StoredValue][] => {
        const row = rows.get(key);
        return row && isLive(row.expiresAt, now) ? [[key, row]] : [];
      }),
    );
  const fake = {
    rows,
    live: async (keys: readonly string[], now: Date) => liveOf(keys, now),
    put: async (key: string, stored: StoredValue) => void rows.set(key, stored),
    putIfAbsent: async (key: string, stored: StoredValue, now: Date) => {
      if (liveOf([key], now).size > 0) return false;
      rows.set(key, stored);
      return true;
    },
    remove: async (keys: readonly string[]) => keys.forEach((key) => rows.delete(key)),
    change: async <T>(keys: readonly string[], now: Date, step: (live: LiveValues) => StateChange<T>) => {
      const change = step(liveOf(keys, now));
      for (const [key, stored] of change.writes ?? []) {
        if (!keys.includes(key)) throw new Error('A state step wrote a key it had not locked');
        if (stored === null) rows.delete(key);
        else rows.set(key, stored);
      }
      return change.result;
    },
  };
  return fake as unknown as FakeStateEntries;
}
