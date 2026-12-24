import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../../commons/audit.service';
import { badRequest, conflict } from '../../commons/refusals';
import { invalidMfaCode } from '../authorization/policy-errors';
import { MfaRepository } from './mfa.repository';
import { NotificationsService } from '../../notifications/notifications.service';
import { AttemptCounter } from '../attempts/attempt-counter';
import { LockoutNotices } from '../attempts/lockout-notices';
import { SECOND_FACTOR_ATTEMPTS, tooManyAttempts } from '../attempts/attempt-limits';
import { StepUpStore, STEP_UP_WINDOW_MS } from './step-up.store';
import { SessionRevocations } from '../authentication/session-revocations';
import { StaffAccess, withPermissionList } from '../authorization/staff-access';
import { assertMayManageStaff } from '../authorization/staff-rules';
import { base32Decode, base32Encode, matchTotp, otpauthUri } from './totp';
import {
  generateRecoveryCodes,
  hashRecoveryCode,
  openSecret,
  parseMfaKey,
  RECOVERY_CODE_COUNT,
  sealSecret,
} from './mfa-crypto';

export type SecondFactorMethod = 'totp' | 'recovery';

const TOTP_SECRET_BYTES = 20;

type MfaState = NonNullable<Awaited<ReturnType<MfaRepository['findMfaState']>>>;

@Injectable()
export class MfaService {
  private readonly key: Buffer;

  constructor(
    private readonly mfaRepository: MfaRepository,
    private readonly stepUpStore: StepUpStore,
    private readonly auditService: AuditService,
    private readonly attempts: AttemptCounter,
    private readonly notifications: NotificationsService,
    private readonly lockoutNotices: LockoutNotices,
    private readonly sessionRevocations: SessionRevocations,
    configService: ConfigService,
  ) {
    this.key = parseMfaKey(configService.getOrThrow<string>('MFA_ENCRYPTION_KEY'));
  }

  /** Creates a new secret (replacing an unconfirmed one) and returns it with the otpauth URI to scan. */
  async startEnrollment(userId: string): Promise<{ secret: string; otpauthUri: string }> {
    const state = await this.findStateOrThrow(userId);
    if (state.mfaEnabledAt) throw conflict('MFA_ALREADY_ENABLED', 'Two-factor authentication is already enabled');
    const secret = base32Encode(randomBytes(TOTP_SECRET_BYTES));
    if (!(await this.mfaRepository.savePendingSecret(userId, sealSecret(this.key, secret, userId)))) {
      throw conflict('MFA_ALREADY_ENABLED', 'Two-factor authentication is already enabled');
    }
    return { secret, otpauthUri: otpauthUri(await this.mfaRepository.findIssuerName(), state.email, secret) };
  }

  /**
   * Confirms enrolment with a first code, turns MFA on and returns the recovery codes, which are shown only now.
   * The confirming session counts as freshly verified for step-up. Audited.
   */
  async confirmEnrollment(userId: string, sessionId: string | undefined, code: string): Promise<string[]> {
    const state = await this.findStateOrThrow(userId);
    if (state.mfaEnabledAt) throw conflict('MFA_ALREADY_ENABLED', 'Two-factor authentication is already enabled');
    if (!state.mfaSecret)
      throw badRequest('MFA_ENROLLMENT_NOT_STARTED', 'Start enrolment with startMfaEnrollment first');
    const now = Date.now();
    const step = matchTotp(this.secretOf(state), code.trim(), now, state.mfaLastUsedStep);
    if (step === null) throw invalidMfaCode();

    const codes = generateRecoveryCodes();
    const hashes = codes.map((recoveryCode) => hashRecoveryCode(this.key, userId, recoveryCode));
    await this.auditService.record(
      async (tx) => {
        if (!(await this.mfaRepository.claimTimeStep(userId, step, tx))) throw invalidMfaCode();
        if (!(await this.mfaRepository.enable(tx, userId, hashes, new Date(now)))) {
          throw conflict('MFA_ALREADY_ENABLED', 'Two-factor authentication is already enabled');
        }
      },
      () => ({
        entity: 'User',
        entityId: userId,
        action: 'MFA_ENABLE',
        userId,
        details: { recoveryCodes: RECOVERY_CODE_COUNT },
      }),
    );
    if (sessionId) await this.stepUpStore.markVerified(userId, sessionId, now);
    this.notifications.sendSecurityNotice(userId, state.email, 'MFA_ENABLED');
    return codes;
  }

  /**
   * Checks a second factor: a current TOTP code (6 digits) or an unused recovery code. A match is used up, so the
   * same TOTP step or recovery code is never accepted twice. Returns null if MFA is off or the code does not match.
   * Each code counts against the account (SECOND_FACTOR_ATTEMPTS); once they are used up, TOO_MANY_REQUESTS TOO_MANY_ATTEMPTS,
   * and the wrong code that used the last one emails the holder (UAT-131).
   */
  async verifySecondFactor(userId: string, code: string): Promise<SecondFactorMethod | null> {
    const state = await this.mfaRepository.findMfaState(userId);
    if (!state?.mfaEnabledAt || !state.mfaSecret) return null;
    const attempt = await this.attempts.attempt(SECOND_FACTOR_ATTEMPTS, userId);
    if (!attempt.allowed) throw tooManyAttempts(attempt.retryAfterSeconds);
    const method = await this.matchSecondFactor(state, code.trim());
    if (method) await this.attempts.clear(SECOND_FACTOR_ATTEMPTS, userId);
    else if (attempt.attemptsLeft === 0 && state.email) {
      await this.lockoutNotices.notify(userId, state.email, 'SECOND_FACTOR_LOCKED');
    }
    return method;
  }

  private async matchSecondFactor(state: MfaState, candidate: string): Promise<SecondFactorMethod | null> {
    const userId = state.id;
    if (/^\d{6}$/.test(candidate)) {
      const step = matchTotp(this.secretOf(state), candidate, Date.now(), state.mfaLastUsedStep);
      return step !== null && (await this.mfaRepository.claimTimeStep(userId, step)) ? 'totp' : null;
    }
    const used = await this.mfaRepository.consumeRecoveryCode(userId, hashRecoveryCode(this.key, userId, candidate));
    if (!used) return null;
    await this.auditService.log({
      entity: 'User',
      entityId: userId,
      action: 'MFA_RECOVERY_CODE_USED',
      userId,
    });
    return 'recovery';
  }

  /** Re-verifies the signed-in session with a second factor; sensitive actions are allowed for 10 minutes. Audited. */
  async stepUp(userId: string, sessionId: string | undefined, code: string): Promise<Date> {
    if (!sessionId) throw new UnauthorizedException('This session predates step-up support: sign in again');
    const state = await this.findStateOrThrow(userId);
    if (!state.mfaEnabledAt) throw badRequest('MFA_NOT_ENABLED', 'Enrol two-factor authentication first');
    const method = await this.verifySecondFactor(userId, code);
    if (!method) throw invalidMfaCode();
    const now = Date.now();
    await this.auditService.log({ entity: 'User', entityId: userId, action: 'STEP_UP', userId, details: { method } });
    await this.stepUpStore.markVerified(userId, sessionId, now);
    return new Date(now + STEP_UP_WINDOW_MS);
  }

  /**
   * Turns a staff member's two-factor off after a lost phone (UAT-118): recovery codes deleted, every session ended, so
   * they sign in with their password and, if their role requires it, enrol again before any staff operation. The
   * staff-account rules apply (only an Owner resets an Owner); never one's own, never a customer's. Audited.
   */
  async resetForStaff(actor: { id: string; access: StaffAccess }, userId: string) {
    if (userId === actor.id) {
      throw badRequest('OWN_MFA_RESET', 'You cannot reset your own two-factor authentication: ask another Owner');
    }
    const { user, email } = await this.auditService.record(
      async (tx) => {
        const target = await this.mfaRepository.lockResetTarget(tx, userId);
        if (!target) throw new NotFoundException('User not found');
        if (!target.role) throw badRequest('NOT_STAFF', "Only a staff member's two-factor authentication can be reset");
        assertMayManageStaff(actor.access, withPermissionList(target.role), 'reset');
        if (!target.mfaEnabledAt) throw conflict('MFA_NOT_ENABLED', 'Two-factor authentication is not enabled');
        return { user: await this.mfaRepository.disable(tx, userId), email: target.email, role: target.role.key };
      },
      ({ role }) => ({ entity: 'User', entityId: userId, action: 'MFA_RESET', userId: actor.id, details: { role } }),
    );
    await this.sessionRevocations.revokeAllSessions(userId);
    if (email) this.notifications.sendSecurityNotice(userId, email, 'MFA_RESET');
    return user;
  }

  /** Replaces the user's recovery codes (used or not) with 10 new ones, shown only now. Audited. */
  async regenerateRecoveryCodes(userId: string): Promise<string[]> {
    const state = await this.findStateOrThrow(userId);
    if (!state.mfaEnabledAt) throw badRequest('MFA_NOT_ENABLED', 'Enrol two-factor authentication first');
    const codes = generateRecoveryCodes();
    const hashes = codes.map((recoveryCode) => hashRecoveryCode(this.key, userId, recoveryCode));
    await this.auditService.record(
      async (tx) => {
        if (!(await this.mfaRepository.replaceRecoveryCodes(tx, userId, hashes))) {
          throw badRequest('MFA_NOT_ENABLED', 'Enrol two-factor authentication first');
        }
      },
      () => ({
        entity: 'User',
        entityId: userId,
        action: 'MFA_RECOVERY_CODES_REGENERATED',
        userId,
        details: { recoveryCodes: RECOVERY_CODE_COUNT },
      }),
    );
    if (state.email) this.notifications.sendSecurityNotice(userId, state.email, 'MFA_RECOVERY_CODES_REGENERATED');
    return codes;
  }

  private secretOf(state: MfaState): Buffer {
    return base32Decode(openSecret(this.key, state.mfaSecret!, state.id));
  }

  private async findStateOrThrow(userId: string): Promise<MfaState> {
    const state = await this.mfaRepository.findMfaState(userId);
    if (!state) throw new NotFoundException('User not found');
    return state;
  }
}
