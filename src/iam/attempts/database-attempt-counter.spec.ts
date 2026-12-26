import { fakeStateEntries } from '../../../test/helpers/state-entries.fake';
import { attemptKey, SIGN_IN_ATTEMPTS } from './attempt-limits';
import { DatabaseAttemptCounter } from './database-attempt-counter';

const NOW = Date.parse('2026-12-26T10:00:00.000Z');
const MINUTE = 60_000;

describe('DatabaseAttemptCounter', () => {
  const build = () => {
    const entries = fakeStateEntries();
    return { entries, counter: new DatabaseAttemptCounter(entries) };
  };
  const advance = (ms: number) => jest.setSystemTime(Date.now() + ms);

  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(() => jest.useRealTimers());

  it('allows 5 passwords, refuses the 6th until the cooldown ends, then counts afresh', async () => {
    const { counter } = build();

    for (const attemptsLeft of [4, 3, 2, 1, 0]) {
      await expect(counter.attempt(SIGN_IN_ATTEMPTS, 'ama@example.com')).resolves.toEqual({
        allowed: true,
        attemptsLeft,
      });
    }
    await expect(counter.attempt(SIGN_IN_ATTEMPTS, 'ama@example.com')).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 15 * 60,
    });
    advance(15 * MINUTE);
    await expect(counter.attempt(SIGN_IN_ATTEMPTS, 'ama@example.com')).resolves.toEqual({
      allowed: true,
      attemptsLeft: 4,
    });
  });

  it('runs the cooldown in full from the last attempt allowed; refused attempts do not extend it', async () => {
    const { counter } = build();
    await counter.attempt(SIGN_IN_ATTEMPTS, 'subject');
    advance(10 * MINUTE);
    for (let i = 0; i < 4; i++) await counter.attempt(SIGN_IN_ATTEMPTS, 'subject');
    advance(10 * MINUTE);

    await expect(counter.increment(SIGN_IN_ATTEMPTS, 'subject')).resolves.toEqual({ count: 6, ttlMs: 5 * MINUTE });
    advance(MINUTE);
    await expect(counter.increment(SIGN_IN_ATTEMPTS, 'subject')).resolves.toEqual({ count: 7, ttlMs: 4 * MINUTE });
  });

  it('reads the count without adding to it, and forgets the failures on success', async () => {
    const { counter } = build();
    await counter.attempt(SIGN_IN_ATTEMPTS, 'subject');
    await counter.attempt(SIGN_IN_ATTEMPTS, 'subject');

    await expect(counter.count(SIGN_IN_ATTEMPTS, 'subject')).resolves.toBe(2);
    await expect(counter.count(SIGN_IN_ATTEMPTS, 'subject')).resolves.toBe(2);
    await counter.clear(SIGN_IN_ATTEMPTS, 'subject');
    await expect(counter.count(SIGN_IN_ATTEMPTS, 'subject')).resolves.toBe(0);
  });

  it('keys the row by the limit and a hash of the subject, never the subject itself', async () => {
    const { entries, counter } = build();

    await counter.attempt(SIGN_IN_ATTEMPTS, 'ama@example.com');

    expect([...entries.rows.keys()]).toEqual([attemptKey(SIGN_IN_ATTEMPTS, 'ama@example.com')]);
    expect(JSON.stringify([...entries.rows])).not.toContain('ama');
  });
});
