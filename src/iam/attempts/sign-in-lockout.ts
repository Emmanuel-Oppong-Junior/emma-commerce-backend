import { AttemptLimit } from './attempt-limits';

/**
 * Failed passwords for one email across every network (D1): past `threshold` within the window, a network that has not
 * signed in to the account recently waits before each attempt. Never a hard lock: the wait is capped.
 */
export const SIGN_IN_ACCOUNT_FAILURES: AttemptLimit = {
  name: 'sign-in-account',
  maxAttempts: 20,
  cooldownMs: 60 * 60 * 1000,
};

/** A network the account signed in from successfully within this time skips the across-network wait. */
export const KNOWN_NETWORK_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const FIRST_DELAY_MS = 1000;
export const MAX_UNKNOWN_NETWORK_DELAY_MS = 15 * 60 * 1000;

/** The password pair counter's subject: one email from one client address. */
export function signInPairSubject(email: string, ip: string): string {
  return `${email}\n${ip}`;
}

/**
 * How long an unknown network must wait between attempts at an email with `failures` failed passwords in the window:
 * none below the threshold, then 1 s doubling with each further failure, capped at 15 minutes.
 */
export function unknownNetworkDelayMs(failures: number): number {
  const beyond = failures - SIGN_IN_ACCOUNT_FAILURES.maxAttempts;
  if (beyond < 0) return 0;
  return Math.min(MAX_UNKNOWN_NETWORK_DELAY_MS, FIRST_DELAY_MS * 2 ** Math.min(beyond, 30));
}

/**
 * Whether a wrong password starts a lockout the holder should hear about: it used the pair's last attempt
 * (`pairAttemptsLeft` 0), or it is the failure that starts the across-network wait.
 */
export function signInLockoutStarted(pairAttemptsLeft: number, accountFailures: number): boolean {
  return pairAttemptsLeft === 0 || accountFailures === SIGN_IN_ACCOUNT_FAILURES.maxAttempts;
}
