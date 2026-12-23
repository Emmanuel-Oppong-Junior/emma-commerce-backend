import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { UsersService } from '../../users/users.service';
import { Role } from '../../users/enums/role.enum';
import { HashingService } from '../hashing/hashing.service';
import { User } from '../../generated/prisma/client';
import { JwtService } from '@nestjs/jwt';
import jwtConfig from '../config/jwt.config';
import { ConfigType } from '@nestjs/config';
import { SignUpInput } from './dto/sign-up.input';
import { SignInInput } from './dto/sign-in.input';
import { RefreshTokenInput } from './dto/refresh-token.input';
import { UsersRepository } from '../../users/users.repository';
import { createHash, createHmac, randomUUID } from 'crypto';
import { NotificationsService } from '../../notifications/notifications.service';
import { LoggerService } from '../../commons/logger.service';
import { EmailVerificationService } from '../../users/email-verification.service';
import { MfaService } from '../mfa/mfa.service';
import { StepUpStore } from '../mfa/step-up.store';
import { accountInactive, invalidMfaCode, mfaRequired } from '../authorization/policy-errors';
import { conflict } from '../../commons/refusals';
import { EMAIL_IN_USE } from '../../users/user-refusals';
import { GuestOrderClaims } from '../../guest-checkout/guest-order-claims.service';
import { ReferralsService } from '../../referrals/referrals.service';
import { AttemptCounter } from '../attempts/attempt-counter';
import { MFA_CHALLENGE_ATTEMPTS } from '../attempts/attempt-limits';
import { SignInLockout } from '../attempts/sign-in-lockout.service';
import { SessionRevocations } from './session-revocations';
import { refreshRefused, refreshUnavailable } from './refresh-refusals';
import { isTransientDatabaseError } from '../../jobs/transient-retry';
import { CartService } from '../../cart/cart.service';
import { SignInAudit, SignInClient, SignInMethod } from './sign-in-audit';

const MFA_CHALLENGE_TTL_SECONDS = 300;
const MFA_CHALLENGE_PURPOSE = 'mfa-challenge';
// Compared against when the email has no password, so the answer takes as long as for a real account.
const DUMMY_PASSWORD = 'no-such-account-password';
// Only when Express gave no address (never behind a configured proxy): such attempts share one counter.
const UNKNOWN_CLIENT_IP = 'unknown';

@Injectable()
export class AuthenticationService {
  private dummyHash?: Promise<string>;

  constructor(
    private readonly userService: UsersService,
    private readonly passwordService: HashingService,
    private readonly jwtServices: JwtService,
    private readonly usersRepository: UsersRepository,
    private readonly notificationsService: NotificationsService,
    private readonly logger: LoggerService,
    private readonly emailVerificationService: EmailVerificationService,
    private readonly mfaService: MfaService,
    private readonly stepUpStore: StepUpStore,
    private readonly guestOrderClaims: GuestOrderClaims,
    private readonly referrals: ReferralsService,
    private readonly attempts: AttemptCounter,
    private readonly signInLockout: SignInLockout,
    private readonly sessionRevocations: SessionRevocations,
    private readonly carts: CartService,
    private readonly signInAudit: SignInAudit,
    @Inject(jwtConfig.KEY)
    private readonly jwtConfiguration: ConfigType<typeof jwtConfig>,
  ) {}

  /**
   * Registers a new user by creating an account with the provided sign-up details, and emails a token
   * that verifies the address. The welcome email follows verification. With a guest order token (P6-G.1) the guest's
   * verified phone becomes the account's and the guest orders placed with it are attached to the account.
   *
   * @throws ConflictException EMAIL_IN_USE - If a user with the provided email already exists.
   * @returns Access and refresh tokens for the newly created user.
   */
  async signUp(signUpInput: SignUpInput) {
    const { email, password, name, guestOrderToken, referralCode, guestCartToken } = signUpInput;
    const findUser = await this.userService.findUserByEmail(email);
    if (findUser)
      throw conflict(EMAIL_IN_USE, 'An account with this email already exists: sign in or reset your password');
    const phoneClaim = guestOrderToken ? await this.guestOrderClaims.phoneClaimForSignUp(guestOrderToken) : null;
    const referral = referralCode ? await this.referrals.check(referralCode) : null;
    const user = await this.userService.createUserByCredentials(
      { email, password, name, role: Role.USER, isActive: true },
      phoneClaim ?? undefined,
    );
    if (phoneClaim) await this.guestOrderClaims.attachToAccount(user.id, phoneClaim.phone);
    if (referral) await this.referrals.enter(user.id, referral, true);
    this.emailVerificationService.sendSignUpVerification(user);
    return this.withGuestCart(user.id, await this.generateTokens(user), guestCartToken);
  }

  /**
   * Authenticates a user with email and password. Unknown emails get the same answer in about the same time (a dummy
   * hash is compared) and are counted alike. Wrong passwords are counted per email and client address
   * (SIGN_IN_ATTEMPTS: that pair waits out the cooldown with TOO_MANY_REQUESTS TOO_MANY_ATTEMPTS) and across addresses
   * (past 20 an hour a network the account has not signed in from waits a growing delay, `SignInLockout`); the account
   * holder is emailed when a lockout starts (UAT-130, UAT-131). Staff sign-ins and wrong passwords are audited (UAT-120).
   *
   * @throws UnauthorizedException - If the credentials are invalid, or (only with the right password) the account is
   * inactive.
   */
  async signIn(signInDto: SignInInput, client: SignInClient = {}) {
    const { email, password, guestCartToken } = signInDto;
    const ticket = await this.signInLockout.admit(email, client.ip ?? UNKNOWN_CLIENT_IP);

    const user = await this.userService.findUserByEmail(email);
    const matches = await this.passwordService.compare(password, user?.password ?? (await this.dummyPasswordHash()));
    if (!user?.password || !matches) {
      if (user) {
        await this.signInAudit.record(user.id, 'SIGN_IN_FAILED', {
          method: 'PASSWORD',
          reason: 'WRONG_PASSWORD',
          client,
        });
      }
      await this.signInLockout.failed(ticket, user);
      throw new UnauthorizedException('Invalid email or password');
    }

    await this.signInLockout.succeeded(ticket);
    return this.withGuestCart(user.id, await this.generateTokens(user, { method: 'PASSWORD', client }), guestCartToken);
  }

  /** Merges the guest cart (UAT-034) only once the sign-in has issued tokens, so a refused one changes no cart. */
  private async withGuestCart(
    userId: string,
    tokens: { accessToken: string; refreshToken: string },
    guestCartToken: string | undefined,
  ) {
    if (!guestCartToken) return tokens;
    return { ...tokens, guestCartMerge: await this.carts.mergeGuestCart(userId, guestCartToken) };
  }

  private dummyPasswordHash(): Promise<string> {
    this.dummyHash ??= this.passwordService.hash(DUMMY_PASSWORD);
    return this.dummyHash;
  }

  /**
   * Issues new tokens using a valid refresh token (rotation).
   * The supplied refresh token is revoked and replaced; presenting it again (even seconds later, so clients refresh one
   * at a time) is taken as theft: every refresh token of the user is revoked and their access tokens stop working
   * (REFRESH_TOKEN_REUSED). A token revoked by sign-out or by ending every session is only refused
   * (REFRESH_TOKEN_REVOKED). A session cannot be refreshed past `sessionMaxTtl` from its original sign-in. A database
   * too busy to rotate the token is SERVICE_UNAVAILABLE REFRESH_UNAVAILABLE with nothing changed, so the client retries.
   *
   * @throws UnauthorizedException - If the token is invalid, revoked, already used, the session is too old, or the user is inactive.
   */
  async refreshToken(refreshTokenInput: RefreshTokenInput) {
    const { sub: userId, sessionStart, sessionId } = await this.verifyRefreshToken(refreshTokenInput.refreshToken);
    const sessionSecondsLeft = sessionStart + this.jwtConfiguration.sessionMaxTtl - Math.floor(Date.now() / 1000);
    if (sessionSecondsLeft <= 0) throw refreshRefused('SESSION_EXPIRED');

    try {
      return await this.rotateSession(
        refreshTokenInput.refreshToken,
        userId,
        sessionStart,
        sessionId,
        sessionSecondsLeft,
      );
    } catch (error) {
      if (isTransientDatabaseError(error)) throw refreshUnavailable();
      throw error;
    }
  }

  private async rotateSession(
    presentedToken: string,
    userId: string,
    sessionStart: number,
    sessionId: string,
    sessionSecondsLeft: number,
  ) {
    const user = await this.userService.findOne(userId);
    if (!user) throw refreshRefused('INVALID_REFRESH_TOKEN');
    if (!user.isActive) throw accountInactive();

    const refreshTtl = Math.min(this.jwtConfiguration.refreshTokenTtl, sessionSecondsLeft);
    const sgen = await this.sessionRevocations.generation(user.id);
    const [accessToken, newRefreshToken] = await Promise.all([
      this.signToken(user.id, this.jwtConfiguration.accessTokenTtl, this.jwtConfiguration.secret!, {
        sid: sessionId,
        sgen,
      }),
      this.signToken(user.id, refreshTtl, this.jwtConfiguration.refreshSecret!, { sessionStart, sid: sessionId }),
    ]);

    const outcome = await this.usersRepository.rotateRefreshToken(
      this.hashToken(presentedToken),
      user.id,
      this.hashToken(newRefreshToken),
      new Date(Date.now() + refreshTtl * 1000),
    );
    switch (outcome) {
      case 'rotated':
        return { accessToken, refreshToken: newRefreshToken };
      case 'reused':
        await Promise.all([
          this.sessionRevocations.revokeSession(sessionId),
          this.sessionRevocations.revokeAllSessions(user.id),
        ]);
        this.logger.warn(
          `Refresh token reuse detected; revoked all sessions of user ${user.id}`,
          AuthenticationService.name,
        );
        throw refreshRefused('REFRESH_TOKEN_REUSED');
      case 'revoked':
        throw refreshRefused('REFRESH_TOKEN_REVOKED');
      case 'invalid':
        throw refreshRefused('INVALID_REFRESH_TOKEN');
    }
  }

  private async verifyRefreshToken(token: string): Promise<{ sub: string; sessionStart: number; sessionId: string }> {
    try {
      const payload = await this.jwtServices.verifyAsync<{
        sub: string;
        iat: number;
        sessionStart?: number;
        sid?: string;
      }>(token, {
        audience: this.jwtConfiguration.audience,
        issuer: this.jwtConfiguration.issuer,
        secret: this.jwtConfiguration.refreshSecret,
      });
      // Tokens issued before sessionStart / sid existed fall back to their own issue time and a new session id.
      return {
        sub: payload.sub,
        sessionStart: payload.sessionStart ?? payload.iat,
        sessionId: payload.sid ?? randomUUID(),
      };
    } catch {
      throw refreshRefused('INVALID_REFRESH_TOKEN');
    }
  }

  /**
   * Signs the caller's session out: revokes the refresh token and ends the session, so its access token stops working
   * at once. Silent success if the token is not found — idempotent by design.
   *
   * @param refreshToken - The raw refresh token string to revoke.
   * @param sessionId - The `sid` of the caller's access token (none on tokens from before sessions had ids).
   * @param userId - The caller, for the audit trail (staff accounts only).
   */
  async signOut(
    refreshToken: string,
    sessionId: string | undefined,
    userId: string,
    client: SignInClient = {},
  ): Promise<boolean> {
    const tokenHash = this.hashToken(refreshToken);
    await this.usersRepository.revokeRefreshTokensByHash(tokenHash);
    if (sessionId) await this.sessionRevocations.revokeSession(sessionId);
    await this.signInAudit.record(userId, 'SIGN_OUT', { client });
    return true;
  }

  /**
   * Initiates a password reset and returns `true` at once whether or not the email has an account.
   * The lookup, token and email run after the response, so neither its content nor its timing reveals which.
   */
  forgotPassword(email: string): Promise<boolean> {
    this.issuePasswordReset(email).catch((error: unknown) => {
      const trace = error instanceof Error ? error.stack : String(error);
      this.logger.error('Password reset request failed', trace, AuthenticationService.name);
    });
    return Promise.resolve(true);
  }

  private async issuePasswordReset(email: string): Promise<void> {
    const user = await this.userService.findUserByEmail(email);
    if (!user) return;

    const resetToken = await this.signToken(
      user.id,
      this.jwtConfiguration.resetTokenTtl,
      this.jwtConfiguration.resetSecret!,
      { purpose: 'password-reset' },
    );
    const tokenHash = this.hashToken(resetToken);
    const expiresAt = new Date(Date.now() + this.jwtConfiguration.resetTokenTtl * 1000);

    await this.usersRepository.savePasswordResetToken(user.id, tokenHash, expiresAt);
    this.notificationsService.sendPasswordReset(user.id, email, resetToken);
  }

  /**
   * Resets the user's password using a valid reset token.
   * @throws UnauthorizedException if the token is invalid or expired.
   */
  async resetPassword(resetToken: string, newPassword: string): Promise<boolean> {
    try {
      await this.jwtServices.verifyAsync<{ sub: string; purpose: string }>(resetToken, {
        audience: this.jwtConfiguration.audience,
        issuer: this.jwtConfiguration.issuer,
        secret: this.jwtConfiguration.resetSecret,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired reset token');
    }

    const tokenHash = this.hashToken(resetToken);
    const user = await this.usersRepository.findByResetToken(tokenHash);
    if (!user) throw new UnauthorizedException('Invalid or expired reset token');

    const hashedPassword = await this.passwordService.hash(newPassword);
    await this.usersRepository.updateAndRevokeSessions(user.id, { password: hashedPassword });
    await this.sessionRevocations.revokeAllSessions(user.id);
    await this.usersRepository.clearPasswordResetToken(user.id);
    this.notificationsService.sendSecurityNotice(user.id, user.email, 'PASSWORD_RESET');
    return true;
  }

  /**
   * Starts a new session after the first factor (password, social login): generates an access + refresh token pair,
   * or, when the user has two-factor authentication, fails with MFA_REQUIRED carrying a challenge for
   * completeMfaSignIn, so no sign-in path skips the second factor. An inactive (archived) account gets ACCOUNT_INACTIVE.
   * `method` and `client` go into the audit entry of a staff sign-in.
   */
  async generateTokens(user: User, signIn: { method: SignInMethod; client?: SignInClient } = { method: 'PASSWORD' }) {
    if (!user.isActive) throw accountInactive();
    if (user.mfaEnabledAt) throw mfaRequired(await this.signMfaChallenge(user.id));
    return this.issueTokens(user, false, signIn.method, signIn.client);
  }

  /**
   * Completes a sign-in that returned MFA_REQUIRED with an authenticator or recovery code. The new session counts as
   * freshly verified for step-up. A challenge takes MFA_CHALLENGE_ATTEMPTS codes, then it is void.
   * @throws UnauthorizedException - If the challenge is invalid, expired or void; BadRequestException INVALID_MFA_CODE if the code does not match.
   */
  async completeMfaSignIn(challenge: string, code: string, guestCartToken?: string, client: SignInClient = {}) {
    const { userId, challengeId } = await this.verifyMfaChallenge(challenge);
    if (!(await this.attempts.attempt(MFA_CHALLENGE_ATTEMPTS, challengeId)).allowed) {
      throw new UnauthorizedException('Invalid or expired challenge');
    }
    const user = await this.userService.findOne(userId);
    if (!user || !user.mfaEnabledAt) throw new UnauthorizedException('Invalid or expired challenge');
    if (!user.isActive) throw accountInactive();
    if (!(await this.mfaService.verifySecondFactor(user.id, code))) {
      await this.signInAudit.record(user.id, 'SIGN_IN_FAILED', { reason: 'WRONG_SECOND_FACTOR', client });
      throw invalidMfaCode();
    }
    return this.withGuestCart(user.id, await this.issueTokens(user, true, undefined, client), guestCartToken);
  }

  /**
   * Persists the refresh token hash, purges expired tokens and gives the session an id (`sid`, for step-up and
   * sign-out) and the user's session generation (`sgen`, so ending every session ends this one). A staff sign-in is
   * audited; the first factor's method is unknown when the session starts at the second factor.
   */
  private async issueTokens(
    user: User,
    secondFactorVerified: boolean,
    method: SignInMethod | undefined,
    client: SignInClient = {},
  ) {
    const sessionStart = Math.floor(Date.now() / 1000);
    const sid = randomUUID();
    const sgen = await this.sessionRevocations.generation(user.id);
    const [accessToken, refreshToken] = await Promise.all([
      this.signToken(user.id, this.jwtConfiguration.accessTokenTtl, this.jwtConfiguration.secret!, { sid, sgen }),
      this.signToken(user.id, this.jwtConfiguration.refreshTokenTtl, this.jwtConfiguration.refreshSecret!, {
        sessionStart,
        sid,
      }),
    ]);
    await Promise.all([this.saveRefreshToken(user.id, refreshToken), this.userService.updateLastLogin(user.id)]);
    if (secondFactorVerified) await this.stepUpStore.markVerified(user.id, sid, Date.now());
    await this.signInAudit.record(user.id, 'SIGN_IN', {
      ...(method && { method }),
      secondFactor: secondFactorVerified,
      client,
    });
    return { accessToken, refreshToken };
  }

  // Signed with a key derived from JWT_SECRET, so a challenge can never pass as an access token.
  private mfaChallengeSecret(): string {
    return createHmac('sha256', this.jwtConfiguration.secret!).update(MFA_CHALLENGE_PURPOSE).digest('hex');
  }

  private signMfaChallenge(userId: string): Promise<string> {
    return this.signToken(userId, MFA_CHALLENGE_TTL_SECONDS, this.mfaChallengeSecret(), {
      purpose: MFA_CHALLENGE_PURPOSE,
    });
  }

  private async verifyMfaChallenge(challenge: string): Promise<{ userId: string; challengeId: string }> {
    try {
      const payload = await this.jwtServices.verifyAsync<{ sub: string; purpose?: string; jti?: string }>(challenge, {
        audience: this.jwtConfiguration.audience,
        issuer: this.jwtConfiguration.issuer,
        secret: this.mfaChallengeSecret(),
      });
      if (payload.purpose !== MFA_CHALLENGE_PURPOSE) throw new Error('not an MFA challenge');
      return { userId: payload.sub, challengeId: payload.jti ?? challenge };
    } catch {
      throw new UnauthorizedException('Invalid or expired challenge');
    }
  }

  private async saveRefreshToken(userId: string, token: string): Promise<void> {
    const tokenHash = this.hashToken(token);
    const expiresAt = new Date(Date.now() + this.jwtConfiguration.refreshTokenTtl * 1000);
    await this.usersRepository.deleteExpiredRefreshTokens(userId);
    await this.usersRepository.createRefreshToken(userId, tokenHash, expiresAt);
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private async signToken<T>(userId: string, expiresIn: number, secret: string, payload?: T) {
    return await this.jwtServices.signAsync(
      { sub: userId, ...payload },
      {
        audience: this.jwtConfiguration.audience,
        issuer: this.jwtConfiguration.issuer,
        secret,
        expiresIn,
        // Without it, two tokens for one user in the same second are identical and collide on tokenHash.
        jwtid: randomUUID(),
      },
    );
  }
}
