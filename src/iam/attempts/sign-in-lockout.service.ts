import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ExpiringKeys } from '../../shared-state/expiring-keys';
import { AttemptCounter } from './attempt-counter';
import { LockoutNotices } from './lockout-notices';
import { SIGN_IN_ATTEMPTS, tooManyAttempts } from './attempt-limits';
import {
  KNOWN_NETWORK_TTL_MS,
  SIGN_IN_ACCOUNT_FAILURES,
  signInLockoutStarted,
  signInPairSubject,
  unknownNetworkDelayMs,
} from './sign-in-lockout';

const hashed = (value: string) => createHash('sha256').update(value).digest('hex');

/** A password attempt let through: what the failure bookkeeping needs. */
export interface SignInTicket {
  email: string;
  ip: string;
  pairAttemptsLeft: number;
}

/**
 * The password lockout (D1, UAT-130) in shared keys (Redis, or StateEntry rows with STATE_BACKEND=database), emails and
 * addresses only as hashes: per email and client address (SIGN_IN_ATTEMPTS), and across addresses a growing wait for
 * networks the account has not signed in from.
 */
@Injectable()
export class SignInLockout {
  constructor(
    private readonly keys: ExpiringKeys,
    private readonly attempts: AttemptCounter,
    private readonly notices: LockoutNotices,
  ) {}

  /** Counts the attempt or refuses it with TOO_MANY_ATTEMPTS; never reads whether the email has an account. */
  async admit(email: string, ip: string): Promise<SignInTicket> {
    const pair = await this.attempts.attempt(SIGN_IN_ATTEMPTS, signInPairSubject(email, ip));
    if (!pair.allowed) throw tooManyAttempts(pair.retryAfterSeconds);
    const ticket = { email, ip, pairAttemptsLeft: pair.attemptsLeft };
    if (await this.keys.exists(this.knownNetworkKey(email, ip))) return ticket;

    const delayMs = unknownNetworkDelayMs(await this.attempts.count(SIGN_IN_ACCOUNT_FAILURES, email));
    if (delayMs === 0) return ticket;
    // One attempt per delay from all unknown networks together, so many addresses gain nothing.
    if (await this.keys.setIfAbsent(this.gateKey(email), '1', delayMs)) return ticket;
    const msLeft = await this.keys.msLeft(this.gateKey(email));
    throw tooManyAttempts(Math.max(1, Math.ceil(msLeft / 1000)));
  }

  /** A wrong password: counts it across networks and tells the holder (an existing account) when a lockout starts. */
  async failed(ticket: SignInTicket, holder: { id: string; email: string | null } | null): Promise<void> {
    const { count } = await this.attempts.increment(SIGN_IN_ACCOUNT_FAILURES, ticket.email);
    if (holder?.email && signInLockoutStarted(ticket.pairAttemptsLeft, count)) {
      await this.notices.notify(holder.id, holder.email, 'SIGN_IN_LOCKED');
    }
  }

  /** The right password: the pair's failures no longer count and the network is known for 30 days. */
  async succeeded(ticket: SignInTicket): Promise<void> {
    await Promise.all([
      this.attempts.clear(SIGN_IN_ATTEMPTS, signInPairSubject(ticket.email, ticket.ip)),
      this.keys.set(this.knownNetworkKey(ticket.email, ticket.ip), '1', KNOWN_NETWORK_TTL_MS),
    ]);
  }

  private knownNetworkKey(email: string, ip: string): string {
    return `auth:sign-in-known-network:${hashed(signInPairSubject(email, ip))}`;
  }

  private gateKey(email: string): string {
    return `auth:sign-in-gate:${hashed(email)}`;
  }
}
