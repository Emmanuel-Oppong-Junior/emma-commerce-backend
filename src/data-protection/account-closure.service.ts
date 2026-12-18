import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { WRONG_PASSWORD } from '../users/user-refusals';
import { User } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../commons/audit.service';
import { HashingService } from '../iam/hashing/hashing.service';
import { isStepUpFresh, StepUpStore } from '../iam/mfa/step-up.store';
import { stepUpRequired } from '../iam/authorization/policy-errors';
import { LoyaltyLedger } from '../loyalty/loyalty-ledger.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AccountClosureRepository } from './account-closure.repository';
import {
  CLOSURE_REFUSAL_MESSAGES,
  ClosureRefusal,
  closureReauthRefusal,
  closureRefusal,
} from './account-closure-rules';

const FORFEIT_REASON = 'Account closed';

/** Who closes the account: the customer themselves, or staff on the customer's request (with the request's reason). */
type ClosedBy = { kind: 'CUSTOMER' } | { kind: 'STAFF'; actorId: string; reason: string };

function refusalError(refusal: ClosureRefusal): HttpException {
  const body = { message: CLOSURE_REFUSAL_MESSAGES[refusal], extensions: { reason: refusal } };
  return refusal === 'STAFF_ACCOUNT' ? new ForbiddenException(body) : new ConflictException(body);
}

/**
 * Account closure (P10-K.5, Ghana Data Protection Act 2012 erasure): under the user row lock, refused while anything is
 * unfinished, then the personal data is cleared, the points forfeited and every session ended in one transaction. The
 * notice goes to the old address afterwards: the queued job carries the address itself, so it never needs the row.
 */
@Injectable()
export class AccountClosureService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: AccountClosureRepository,
    private readonly audit: AuditService,
    private readonly hashing: HashingService,
    private readonly stepUpStore: StepUpStore,
    private readonly loyalty: LoyaltyLedger,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * @throws BadRequestException PASSWORD_REQUIRED without a password (a social-only account sets one first).
   * @throws ForbiddenException WRONG_PASSWORD, STEP_UP_REQUIRED (two-factor accounts), STAFF_ACCOUNT.
   * @throws ConflictException ACCOUNT_ALREADY_CLOSED, OPEN_ORDERS, OPEN_RETURNS, OPEN_REFUNDS.
   */
  async closeOwnAccount(userId: string, sessionId: string | undefined, password: string | undefined): Promise<void> {
    const user = await this.findUser(userId);
    const stepUpAt = user.mfaEnabledAt && sessionId ? await this.stepUpStore.lastVerifiedAt(userId, sessionId) : null;
    const reauth = closureReauthRefusal({
      hasPassword: user.password !== null,
      passwordGiven: !!password,
      mfaEnabled: user.mfaEnabledAt !== null,
      stepUpFresh: isStepUpFresh(stepUpAt, Date.now()),
    });
    if (reauth === 'PASSWORD_REQUIRED') {
      throw new BadRequestException({
        message: user.password
          ? 'Enter your password to close your account'
          : 'Set a password with forgotPassword first, then close your account with it',
        extensions: { reason: 'PASSWORD_REQUIRED' },
      });
    }
    if (!(await this.hashing.compare(password!, user.password!))) {
      throw new BadRequestException({ message: 'Password is incorrect', extensions: { reason: WRONG_PASSWORD } });
    }
    if (reauth === 'STEP_UP_REQUIRED') throw stepUpRequired();
    await this.close(userId, { kind: 'CUSTOMER' });
  }

  /** Staff close a customer's account on their request (user.manage + step-up), audited with the reason. */
  async closeCustomerAccount(userId: string, reason: string, actorId: string): Promise<User> {
    await this.findUser(userId);
    return this.close(userId, { kind: 'STAFF', actorId, reason });
  }

  private async close(userId: string, by: ClosedBy): Promise<User> {
    const now = new Date();
    const actorId = by.kind === 'STAFF' ? by.actorId : null;
    const { closed, previousEmail } = await this.audit.record(
      async (tx) => {
        const user = await this.repository.lockUser(tx, userId);
        if (!user) throw new NotFoundException('User not found');
        const refusal = closureRefusal(await this.repository.facts(tx, user));
        if (refusal) throw refusalError(refusal);
        // An ADJUST names who made it (CHECK): the staff member, or the customer closing their own account.
        await this.loyalty.forfeit(tx, userId, FORFEIT_REASON, actorId ?? userId, now);
        return { closed: await this.repository.anonymise(tx, userId, now, actorId), previousEmail: user.email };
      },
      () => ({
        entity: 'User',
        entityId: userId,
        action: 'ACCOUNT_CLOSE',
        userId: actorId ?? userId,
        details: { closedBy: by.kind, ...(by.kind === 'STAFF' && { reason: by.reason }) },
      }),
    );
    this.notifications.sendSecurityNotice(userId, previousEmail, 'ACCOUNT_CLOSED');
    return closed;
  }

  private async findUser(userId: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }
}
