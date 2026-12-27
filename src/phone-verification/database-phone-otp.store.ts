import { Injectable } from '@nestjs/common';
import { StateEntriesRepository } from '../shared-state/database/state-entries.repository';
import {
  counterOf,
  expiresAfter,
  incremented,
  LiveValues,
  msLeft,
  StateChange,
  StoredValue,
} from '../shared-state/database/stored-value';
import {
  OTP_DAILY_SENDS_PER_ACCOUNT,
  OTP_DAILY_SENDS_PER_PHONE,
  OTP_DAILY_WINDOW_SECONDS,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_SECONDS,
  OTP_TTL_SECONDS,
  OtpLimit,
  otpKeys,
} from './phone-otp';
import { IssueOutcome, PhoneOtpStore, VerifyOutcome } from './phone-otp.store';

type OtpKeys = ReturnType<typeof otpKeys>;

/** The code key's value: what the Redis hash holds. */
interface StoredCode {
  hash: string;
  attempts: number;
}

function refused(limit: OtpLimit, stored: StoredValue | undefined, now: Date): StateChange<IssueOutcome> {
  return { result: { issued: false, limit, retryAfterSeconds: Math.max(1, Math.ceil(msLeft(stored, now) / 1000)) } };
}

/**
 * The Redis issue script as a step: refused while the cooldown or a daily cap holds (the wait is that key's time
 * left); otherwise a new code replaces any earlier one, the cooldown starts and both daily counters rise, each daily
 * window starting at its first send.
 */
export function issueCode(live: LiveValues, keys: OtpKeys, codeHash: string, now: Date): StateChange<IssueOutcome> {
  const cooldown = live.get(keys.cooldown);
  if (cooldown) return refused(OtpLimit.COOLDOWN, cooldown, now);
  const phoneDaily = live.get(keys.phoneDaily);
  if (counterOf(phoneDaily) >= OTP_DAILY_SENDS_PER_PHONE) return refused(OtpLimit.PHONE_DAILY, phoneDaily, now);
  const accountDaily = live.get(keys.accountDaily);
  if (counterOf(accountDaily) >= OTP_DAILY_SENDS_PER_ACCOUNT) return refused(OtpLimit.ACCOUNT_DAILY, accountDaily, now);
  const code: StoredCode = { hash: codeHash, attempts: 0 };
  const dailyWindowMs = OTP_DAILY_WINDOW_SECONDS * 1000;
  return {
    result: { issued: true },
    writes: new Map([
      [keys.code, { value: JSON.stringify(code), expiresAt: expiresAfter(now, OTP_TTL_SECONDS * 1000) }],
      [keys.cooldown, { value: '1', expiresAt: expiresAfter(now, OTP_RESEND_COOLDOWN_SECONDS * 1000) }],
      [keys.phoneDaily, incremented(phoneDaily, now, dailyWindowMs)],
      [keys.accountDaily, incremented(accountDaily, now, dailyWindowMs)],
    ]),
  };
}

/**
 * The Redis verify script as a step: a match uses the code up; a wrong code counts an attempt (the code keeps its
 * expiry) and the one that uses the last attempt deletes it.
 */
export function verifyCode(live: LiveValues, codeKey: string, codeHash: string): StateChange<VerifyOutcome> {
  const stored = live.get(codeKey);
  if (!stored) return { result: { result: 'NO_CODE' } };
  const code = JSON.parse(stored.value) as StoredCode;
  if (code.hash === codeHash) return { result: { result: 'MATCH' }, writes: new Map([[codeKey, null]]) };
  const attempts = code.attempts + 1;
  if (attempts >= OTP_MAX_ATTEMPTS) {
    return { result: { result: 'ATTEMPTS_EXCEEDED' }, writes: new Map([[codeKey, null]]) };
  }
  const counted: StoredValue = { value: JSON.stringify({ ...code, attempts }), expiresAt: stored.expiresAt };
  return {
    result: { result: 'MISMATCH', attemptsLeft: OTP_MAX_ATTEMPTS - attempts },
    writes: new Map([[codeKey, counted]]),
  };
}

/** Phone codes on StateEntry rows (STATE_BACKEND=database), under the Redis keys: one locked transaction per call. */
@Injectable()
export class DatabasePhoneOtpStore extends PhoneOtpStore {
  constructor(private readonly entries: StateEntriesRepository) {
    super();
  }

  issue(userId: string, phone: string, codeHash: string): Promise<IssueOutcome> {
    const keys = otpKeys(userId, phone);
    const now = new Date();
    return this.entries.change([keys.code, keys.cooldown, keys.phoneDaily, keys.accountDaily], now, (live) =>
      issueCode(live, keys, codeHash, now),
    );
  }

  verify(userId: string, phone: string, codeHash: string): Promise<VerifyOutcome> {
    const { code } = otpKeys(userId, phone);
    return this.entries.change([code], new Date(), (live) => verifyCode(live, code, codeHash));
  }
}
