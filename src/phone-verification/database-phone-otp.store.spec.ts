import { fakeStateEntries } from '../../test/helpers/state-entries.fake';
import { OtpLimit, otpKeys } from './phone-otp';
import { DatabasePhoneOtpStore } from './database-phone-otp.store';

const NOW = Date.parse('2026-12-26T10:00:00.000Z');
const SECOND = 1_000;
const HOUR = 3_600_000;
const PHONE = '+233244123456';

describe('DatabasePhoneOtpStore', () => {
  const build = () => {
    const entries = fakeStateEntries();
    return { entries, store: new DatabasePhoneOtpStore(entries) };
  };
  const advance = (ms: number) => jest.setSystemTime(Date.now() + ms);

  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(() => jest.useRealTimers());

  describe('issue', () => {
    it('stores a code and refuses another for 60 seconds', async () => {
      const { store } = build();

      await expect(store.issue('u1', PHONE, 'hash-1')).resolves.toEqual({ issued: true });
      advance(17 * SECOND);
      await expect(store.issue('u1', PHONE, 'hash-2')).resolves.toEqual({
        issued: false,
        limit: OtpLimit.COOLDOWN,
        retryAfterSeconds: 43,
      });
      advance(43 * SECOND);
      await expect(store.issue('u1', PHONE, 'hash-2')).resolves.toEqual({ issued: true });
    });

    it('caps a phone at 5 codes a day from its first send, across accounts', async () => {
      const { store } = build();
      for (let i = 0; i < 5; i++) {
        await expect(store.issue(`u${i}`, PHONE, 'hash')).resolves.toEqual({ issued: true });
        advance(HOUR);
      }

      await expect(store.issue('u9', PHONE, 'hash')).resolves.toEqual({
        issued: false,
        limit: OtpLimit.PHONE_DAILY,
        retryAfterSeconds: 19 * 3_600,
      });
      advance(19 * HOUR);
      await expect(store.issue('u9', PHONE, 'hash')).resolves.toEqual({ issued: true });
    });

    it('caps an account at 10 codes a day, across phones', async () => {
      const { store } = build();
      for (let i = 0; i < 10; i++) {
        await expect(store.issue('u1', `+23324412340${i}`, 'hash')).resolves.toEqual({ issued: true });
      }

      await expect(store.issue('u1', '+233244123499', 'hash')).resolves.toMatchObject({
        issued: false,
        limit: OtpLimit.ACCOUNT_DAILY,
      });
    });

    it('keeps no phone number in any key or value', async () => {
      const { entries, store } = build();

      await store.issue('u1', PHONE, 'hash');

      const keys = otpKeys('u1', PHONE);
      expect([...entries.rows.keys()].sort()).toEqual(
        [keys.code, keys.cooldown, keys.phoneDaily, keys.accountDaily].sort(),
      );
      expect(JSON.stringify([...entries.rows])).not.toContain('244123456');
    });
  });

  describe('verify', () => {
    it('matches the code once', async () => {
      const { store } = build();
      await store.issue('u1', PHONE, 'right');

      await expect(store.verify('u1', PHONE, 'right')).resolves.toEqual({ result: 'MATCH' });
      await expect(store.verify('u1', PHONE, 'right')).resolves.toEqual({ result: 'NO_CODE' });
    });

    it('counts wrong codes and deletes the code with the fifth', async () => {
      const { store } = build();
      await store.issue('u1', PHONE, 'right');

      for (const attemptsLeft of [4, 3, 2, 1]) {
        await expect(store.verify('u1', PHONE, 'wrong')).resolves.toEqual({ result: 'MISMATCH', attemptsLeft });
      }
      await expect(store.verify('u1', PHONE, 'wrong')).resolves.toEqual({ result: 'ATTEMPTS_EXCEEDED' });
      await expect(store.verify('u1', PHONE, 'right')).resolves.toEqual({ result: 'NO_CODE' });
    });

    it('lets a code expire 10 minutes after it was sent, wrong entries not extending it', async () => {
      const { store } = build();
      await store.issue('u1', PHONE, 'right');
      advance(9 * 60 * SECOND);
      await store.verify('u1', PHONE, 'wrong');

      advance(60 * SECOND);

      await expect(store.verify('u1', PHONE, 'right')).resolves.toEqual({ result: 'NO_CODE' });
    });

    it('replaces an earlier code with a new one, its attempts starting again', async () => {
      const { store } = build();
      await store.issue('u1', PHONE, 'first');
      await store.verify('u1', PHONE, 'wrong');
      advance(60 * SECOND);
      await store.issue('u1', PHONE, 'second');

      await expect(store.verify('u1', PHONE, 'first')).resolves.toEqual({ result: 'MISMATCH', attemptsLeft: 4 });
      await expect(store.verify('u1', PHONE, 'second')).resolves.toEqual({ result: 'MATCH' });
    });
  });
});
