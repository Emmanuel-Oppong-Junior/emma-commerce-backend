import { HttpException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { tooManyRequests } from '../../commons/refusals';

/** Counts attempts at a secret per subject; after `maxAttempts` within the cooldown the subject waits it out. */
export interface AttemptLimit {
  name: string;
  maxAttempts: number;
  cooldownMs: number;
}

/**
 * Passwords per email and client address (D1), known email or not (so a lockout reveals nothing about which emails have
 * accounts): a stranger's network is blocked, not the account.
 */
export const SIGN_IN_ATTEMPTS: AttemptLimit = { name: 'sign-in', maxAttempts: 5, cooldownMs: 15 * 60 * 1000 };

/** Second-factor codes (TOTP or recovery) per account, across sign-in completion and step-up. */
export const SECOND_FACTOR_ATTEMPTS: AttemptLimit = {
  name: 'second-factor',
  maxAttempts: 5,
  cooldownMs: 60 * 60 * 1000,
};

/** Second-factor codes per MFA challenge; it lives 5 minutes, so the counter need not outlive it. */
export const MFA_CHALLENGE_ATTEMPTS: AttemptLimit = {
  name: 'mfa-challenge',
  maxAttempts: 3,
  cooldownMs: 5 * 60 * 1000,
};

export const TOO_MANY_ATTEMPTS = 'TOO_MANY_ATTEMPTS';

export type AttemptOutcome = { allowed: true; attemptsLeft: number } | { allowed: false; retryAfterSeconds: number };

/** The counter key: the subject (an email, a user or challenge id) only as a hash, never in clear in Redis. */
export function attemptKey(limit: AttemptLimit, subject: string): string {
  return `auth:attempts:${limit.name}:${createHash('sha256').update(subject).digest('hex')}`;
}

/** This attempt is the `count`th within the window; the counter expires in `ttlMs`. */
export function attemptOutcome(limit: AttemptLimit, count: number, ttlMs: number): AttemptOutcome {
  if (count <= limit.maxAttempts) return { allowed: true, attemptsLeft: limit.maxAttempts - count };
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)) };
}

export function tooManyAttempts(retryAfterSeconds: number): HttpException {
  return tooManyRequests(
    TOO_MANY_ATTEMPTS,
    `Too many failed attempts: try again in ${retryAfterSeconds} seconds`,
    retryAfterSeconds,
  );
}
