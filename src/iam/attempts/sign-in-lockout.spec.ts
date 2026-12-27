import { attemptKey, SIGN_IN_ATTEMPTS } from './attempt-limits';
import { RedisAttemptCounter } from './attempt-counter';
import { LockoutNotices } from './lockout-notices';
import {
  MAX_UNKNOWN_NETWORK_DELAY_MS,
  SIGN_IN_ACCOUNT_FAILURES,
  signInLockoutStarted,
  signInPairSubject,
  unknownNetworkDelayMs,
} from './sign-in-lockout';
import { SignInLockout } from './sign-in-lockout.service';
import { RedisExpiringKeys } from '../../shared-state/redis-expiring-keys';

describe('sign-in lockout rules (D1)', () => {
  it('counts passwords per email and address: 5 in 15 minutes block that pair', () => {
    expect(SIGN_IN_ATTEMPTS).toMatchObject({ maxAttempts: 5, cooldownMs: 15 * 60 * 1000 });
    expect(signInPairSubject('ama@example.com', '198.51.100.4')).not.toBe(
      signInPairSubject('ama@example.com', '198.51.100.5'),
    );
  });

  it('lets unknown networks in freely up to 20 failures an hour, then makes them wait longer and longer, capped', () => {
    expect(SIGN_IN_ACCOUNT_FAILURES).toMatchObject({ maxAttempts: 20, cooldownMs: 60 * 60 * 1000 });
    expect(unknownNetworkDelayMs(0)).toBe(0);
    expect(unknownNetworkDelayMs(19)).toBe(0);
    expect(unknownNetworkDelayMs(20)).toBe(1000);
    expect(unknownNetworkDelayMs(21)).toBe(2000);
    expect(unknownNetworkDelayMs(25)).toBe(32_000);
    expect(unknownNetworkDelayMs(30)).toBe(MAX_UNKNOWN_NETWORK_DELAY_MS);
    expect(unknownNetworkDelayMs(10_000)).toBe(15 * 60 * 1000);
  });

  it('starts a lockout on the failure that used the pair up or reached the across-network threshold', () => {
    expect(signInLockoutStarted(0, 3)).toBe(true);
    expect(signInLockoutStarted(2, 20)).toBe(true);
    expect(signInLockoutStarted(1, 19)).toBe(false);
    expect(signInLockoutStarted(3, 21)).toBe(false);
  });
});

describe('SignInLockout', () => {
  const redis = { eval: jest.fn(), get: jest.fn(), del: jest.fn(), exists: jest.fn(), set: jest.fn(), pttl: jest.fn() };
  const notices = { notify: jest.fn() };
  const lockout = new SignInLockout(
    new RedisExpiringKeys(redis as never),
    new RedisAttemptCounter(redis as never),
    notices as never,
  );
  const email = 'ama@example.com';
  const ip = '198.51.100.4';

  beforeEach(() => {
    jest.resetAllMocks();
    redis.eval.mockResolvedValue([1, 900_000]);
    redis.get.mockResolvedValue(null);
    redis.exists.mockResolvedValue(0);
  });

  it('refuses a pair that used up its attempts, whoever the email belongs to', async () => {
    redis.eval.mockResolvedValue([6, 600_000]);

    await expect(lockout.admit(email, ip)).rejects.toMatchObject({
      response: { extensions: { reason: 'TOO_MANY_ATTEMPTS', retryAfterSeconds: 600 } },
    });
    expect(redis.eval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      attemptKey(SIGN_IN_ATTEMPTS, signInPairSubject(email, ip)),
      5,
      15 * 60 * 1000,
    );
  });

  it('lets a known network in under attack without the wait', async () => {
    redis.exists.mockResolvedValue(1);
    redis.get.mockResolvedValue('40');

    await expect(lockout.admit(email, ip)).resolves.toEqual({ email, ip, pairAttemptsLeft: 4 });
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('gives unknown networks one attempt per delay between them once past the threshold', async () => {
    redis.get.mockResolvedValue('22');
    redis.set.mockResolvedValueOnce('OK').mockResolvedValueOnce(null);
    redis.pttl.mockResolvedValue(2500);

    await expect(lockout.admit(email, ip)).resolves.toMatchObject({ pairAttemptsLeft: 4 });
    expect(redis.set).toHaveBeenCalledWith(
      expect.stringMatching(/^auth:sign-in-gate:[0-9a-f]{64}$/),
      '1',
      'PX',
      4000,
      'NX',
    );
    await expect(lockout.admit(email, '203.0.113.9')).rejects.toMatchObject({
      response: { extensions: { reason: 'TOO_MANY_ATTEMPTS', retryAfterSeconds: 3 } },
    });
  });

  it('emails the holder when a failure starts a lockout, never for an unknown email', async () => {
    redis.eval.mockResolvedValue([20, 3_600_000]);
    const ticket = { email, ip, pairAttemptsLeft: 2 };

    await lockout.failed(ticket, null);
    expect(notices.notify).not.toHaveBeenCalled();
    await lockout.failed(ticket, { id: 'u1', email });
    expect(notices.notify).toHaveBeenCalledWith('u1', email, 'SIGN_IN_LOCKED');
  });

  it('forgets the pair failures on success and remembers the network for 30 days, keys hashed', async () => {
    await lockout.succeeded({ email, ip, pairAttemptsLeft: 4 });

    expect(redis.del).toHaveBeenCalledWith(attemptKey(SIGN_IN_ATTEMPTS, signInPairSubject(email, ip)));
    const [knownKey, , , ttl] = redis.set.mock.calls[0] as [string, string, string, number];
    expect(knownKey).toMatch(/^auth:sign-in-known-network:[0-9a-f]{64}$/);
    expect(ttl).toBe(30 * 24 * 60 * 60 * 1000);
    for (const [key] of [...redis.set.mock.calls, ...redis.del.mock.calls] as string[][]) {
      expect(key).not.toContain('ama');
      expect(key).not.toContain('198.51');
    }
  });
});

describe('LockoutNotices', () => {
  const redis = { set: jest.fn() };
  const notifications = { sendSecurityNotice: jest.fn() };
  const signInAudit = { record: jest.fn() };
  const notices = new LockoutNotices(
    new RedisExpiringKeys(redis as never),
    notifications as never,
    signInAudit as never,
  );

  it('sends one notice of a kind per account and hour, and audits every lockout (UAT-120)', async () => {
    redis.set.mockResolvedValueOnce('OK').mockResolvedValueOnce(null);

    await notices.notify('u1', 'ama@example.com', 'SIGN_IN_LOCKED');
    await notices.notify('u1', 'ama@example.com', 'SIGN_IN_LOCKED');

    expect(notifications.sendSecurityNotice).toHaveBeenCalledTimes(1);
    expect(signInAudit.record.mock.calls).toEqual([
      ['u1', 'SIGN_IN_LOCKED'],
      ['u1', 'SIGN_IN_LOCKED'],
    ]);
    expect(notifications.sendSecurityNotice).toHaveBeenCalledWith('u1', 'ama@example.com', 'SIGN_IN_LOCKED');
    expect(redis.set).toHaveBeenCalledWith(
      expect.stringMatching(/^auth:lockout-notice:SIGN_IN_LOCKED:[0-9a-f]{64}$/),
      '1',
      'PX',
      60 * 60 * 1000,
      'NX',
    );
  });
});
