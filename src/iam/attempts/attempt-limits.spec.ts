import {
  attemptKey,
  attemptOutcome,
  MFA_CHALLENGE_ATTEMPTS,
  SECOND_FACTOR_ATTEMPTS,
  SIGN_IN_ATTEMPTS,
  tooManyAttempts,
} from './attempt-limits';
import { RedisAttemptCounter } from './attempt-counter';

describe('attempt limits', () => {
  it('allows up to the limit, then refuses until the counter expires (rounded up to whole seconds)', () => {
    expect(attemptOutcome(SIGN_IN_ATTEMPTS, 4, 60_000)).toEqual({ allowed: true, attemptsLeft: 1 });
    expect(attemptOutcome(SIGN_IN_ATTEMPTS, 5, 60_000)).toEqual({ allowed: true, attemptsLeft: 0 });
    expect(attemptOutcome(SIGN_IN_ATTEMPTS, 6, 899_001)).toEqual({ allowed: false, retryAfterSeconds: 900 });
    expect(attemptOutcome(SIGN_IN_ATTEMPTS, 7, -1)).toEqual({ allowed: false, retryAfterSeconds: 1 });
  });

  it('limits passwords to 5 per 15 minutes, second factors to 5 an hour and a challenge to 3', () => {
    expect(SIGN_IN_ATTEMPTS).toMatchObject({ maxAttempts: 5, cooldownMs: 15 * 60 * 1000 });
    expect(SECOND_FACTOR_ATTEMPTS).toMatchObject({ maxAttempts: 5, cooldownMs: 60 * 60 * 1000 });
    expect(MFA_CHALLENGE_ATTEMPTS).toMatchObject({ maxAttempts: 3 });
  });

  it('keys counters by limit and a hash of the subject, never the subject itself', () => {
    const key = attemptKey(SIGN_IN_ATTEMPTS, 'ama@example.com');

    expect(key).toMatch(/^auth:attempts:sign-in:[0-9a-f]{64}$/);
    expect(key).not.toContain('ama');
    expect(attemptKey(SECOND_FACTOR_ATTEMPTS, 'ama@example.com')).not.toBe(key);
  });

  it('refuses with 429 TOO_MANY_REQUESTS, TOO_MANY_ATTEMPTS and the wait', () => {
    const error = tooManyAttempts(42);

    expect(error.getStatus()).toBe(429);
    expect(error.getResponse()).toMatchObject({ extensions: { reason: 'TOO_MANY_ATTEMPTS', retryAfterSeconds: 42 } });
  });
});

describe('RedisAttemptCounter', () => {
  const redis = { eval: jest.fn(), del: jest.fn() };
  const counter = new RedisAttemptCounter(redis as never);

  it('counts an attempt atomically against the limit and cooldown', async () => {
    redis.eval.mockResolvedValue([6, 120_000]);

    await expect(counter.attempt(SIGN_IN_ATTEMPTS, 'a@b.c')).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 120,
    });
    expect(redis.eval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      attemptKey(SIGN_IN_ATTEMPTS, 'a@b.c'),
      5,
      15 * 60 * 1000,
    );
  });

  it('forgets the failures on success', async () => {
    await counter.clear(SIGN_IN_ATTEMPTS, 'a@b.c');

    expect(redis.del).toHaveBeenCalledWith(attemptKey(SIGN_IN_ATTEMPTS, 'a@b.c'));
  });
});
