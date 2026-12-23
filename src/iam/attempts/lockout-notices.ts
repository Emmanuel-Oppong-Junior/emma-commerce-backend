import { Inject, Injectable } from '@nestjs/common';
import { Redis } from 'ioredis';
import { createHash } from 'node:crypto';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { NotificationsService } from '../../notifications/notifications.service';
import { SignInAudit } from '../authentication/sign-in-audit';

/** At most one lockout notice of a kind per account in this time, however many networks trip it. */
const LOCKOUT_NOTICE_WINDOW_MS = 60 * 60 * 1000;

export type LockoutKind = 'SIGN_IN_LOCKED' | 'SECOND_FACTOR_LOCKED';

/** Emails the account holder when their password or second factor gets locked (UAT-131) and audits it (UAT-120). */
@Injectable()
export class LockoutNotices {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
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
    if (await this.redis.set(key, '1', 'PX', LOCKOUT_NOTICE_WINDOW_MS, 'NX')) {
      this.notifications.sendSecurityNotice(userId, email, kind);
    }
  }
}
