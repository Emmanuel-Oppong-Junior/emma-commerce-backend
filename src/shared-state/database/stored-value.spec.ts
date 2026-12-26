import { counterOf, incrementCounters, incremented, isLive, msLeft } from './stored-value';

const NOW = new Date('2026-12-26T10:00:00.000Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);

describe('stored values', () => {
  it('is live until its expiry, and forever without one', () => {
    expect(isLive(later(1), NOW)).toBe(true);
    expect(isLive(NOW, NOW)).toBe(false);
    expect(isLive(later(-1), NOW)).toBe(false);
    expect(isLive(null, NOW)).toBe(true);
  });

  it('reads the time left as PTTL does, 0 for a value without expiry or none', () => {
    expect(msLeft({ value: '1', expiresAt: later(1_500) }, NOW)).toBe(1_500);
    expect(msLeft({ value: '1', expiresAt: null }, NOW)).toBe(0);
    expect(msLeft(undefined, NOW)).toBe(0);
  });

  it('reads a counter, 0 when absent, and fails on a value that is no integer, as INCR does', () => {
    expect(counterOf({ value: '7', expiresAt: null })).toBe(7);
    expect(counterOf(undefined)).toBe(0);
    expect(() => counterOf({ value: '{"hash":"x"}', expiresAt: null })).toThrow('not an integer');
  });

  describe('incremented', () => {
    it('starts a counter at 1 with its window from now', () => {
      expect(incremented(undefined, NOW, 60_000)).toEqual({ value: '1', expiresAt: later(60_000) });
    });

    it('keeps the window of a live counter: it starts at the first count', () => {
      expect(incremented({ value: '4', expiresAt: later(5_000) }, NOW, 60_000)).toEqual({
        value: '5',
        expiresAt: later(5_000),
      });
    });

    it('gives a counter without an expiry its window, and none when there is no window', () => {
      expect(incremented({ value: '2', expiresAt: null }, NOW, 60_000)).toEqual({
        value: '3',
        expiresAt: later(60_000),
      });
      expect(incremented({ value: '2', expiresAt: null }, NOW)).toEqual({ value: '3', expiresAt: null });
      expect(incremented(undefined, NOW)).toEqual({ value: '1', expiresAt: null });
    });
  });

  it('increments every counter of a step, a key named twice counting twice', () => {
    const live = new Map([['velocity:A', { value: '2', expiresAt: later(1_000) }]]);

    const change = incrementCounters(
      live,
      [
        { key: 'velocity:A', windowMs: 60_000 },
        { key: 'velocity:B', windowMs: 60_000 },
        { key: 'velocity:B', windowMs: 60_000 },
      ],
      NOW,
    );

    expect(change.result).toEqual([3, 1, 2]);
    expect(change.writes).toEqual(
      new Map([
        ['velocity:A', { value: '3', expiresAt: later(1_000) }],
        ['velocity:B', { value: '2', expiresAt: later(60_000) }],
      ]),
    );
  });
});
