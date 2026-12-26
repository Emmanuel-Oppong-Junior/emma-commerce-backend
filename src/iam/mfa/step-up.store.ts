import { Injectable } from '@nestjs/common';
import { ExpiringKeys } from '../../shared-state/expiring-keys';

/** How long an MFA verification lets a session perform sensitive actions (ADR-0013 step-up). */
export const STEP_UP_WINDOW_MS = 10 * 60 * 1000;

/** True while `verifiedAtMs` is less than the step-up window before `nowMs`. */
export function isStepUpFresh(verifiedAtMs: number | null, nowMs: number): boolean {
  return verifiedAtMs !== null && nowMs >= verifiedAtMs && nowMs - verifiedAtMs < STEP_UP_WINDOW_MS;
}

/**
 * Per-session record of the last MFA verification, a shared key (Redis, or a StateEntry row with
 * STATE_BACKEND=database) so every API instance sees it; it expires with the window.
 */
@Injectable()
export class StepUpStore {
  constructor(private readonly keys: ExpiringKeys) {}

  async markVerified(userId: string, sessionId: string, verifiedAtMs: number): Promise<void> {
    await this.keys.set(this.key(userId, sessionId), String(verifiedAtMs), STEP_UP_WINDOW_MS);
  }

  /** One round trip, or one query on the primary key. */
  async lastVerifiedAt(userId: string, sessionId: string): Promise<number | null> {
    const value = await this.keys.get(this.key(userId, sessionId));
    return value === null ? null : Number(value);
  }

  private key(userId: string, sessionId: string): string {
    return `mfa:step-up:${userId}:${sessionId}`;
  }
}
