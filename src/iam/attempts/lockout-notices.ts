import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ExpiringKeys } from '../../shared-state/expiring-keys';
import { NotificationsService } from '../../notifications/notifications.service';
import { SignInAudit } from '../authentication/sign-in-audit';

/** At most one lockout notice of a kind per account in this time, however many networks trip it. */
const LOCKOUT_NOTICE_WINDOW_MS = 60 * 60 * 1000;

export type LockoutKind = 'SIGN_IN_LOCKED' | 'SECOND_FACTOR_LOCKED';

/** Emails the account holder when their password or second factor gets locked (UAT-131) and audits it (UAT-120). */
@Injectable()
export class LockoutNotices {
  constructor(
    private readonly keys: ExpiringKeys,
    private readonly notifications: NotificationsService,
    private readonly signInAudit: SignInAudit,
  ) {}

  /**
   * Records the lockout in the audit trail (staff accounts) and queues the `account.security_changed` notice unless
   * one of this kind went to the account within the window.
   */
  async notify(userId: string, email: string, kind: LockoutKind): Promise<void> {
    await this.signInAudit.record(userId, kind);
    const key = `auth:lockout-notice:${kind}:${createHash('sha256').update(userId).digest('hex')}`;
    if (await this.keys.setIfAbsent(key, '1', LOCKOUT_NOTICE_WINDOW_MS)) {
      this.notifications.sendSecurityNotice(userId, email, kind);
    }
  }
}
