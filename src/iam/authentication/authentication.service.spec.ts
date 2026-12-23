import { CartService } from '../../cart/cart.service';
import { Test, TestingModule } from '@nestjs/testing';
import { SessionRevocations } from './session-revocations';
import { AuthenticationService } from './authentication.service';
import { UsersService } from '../../users/users.service';
import { UsersRepository } from '../../users/users.repository';
import { HashingService } from '../hashing/hashing.service';
import { JwtService } from '@nestjs/jwt';
import { ConfigModule } from '@nestjs/config';
import jwtConfig from '../config/jwt.config';
import { Role } from '../../users/enums/role.enum';
import { SignUpInput } from './dto/sign-up.input';
import { SignInInput } from './dto/sign-in.input';
import { Prisma, User } from '../../generated/prisma/client';
import { HttpException, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'crypto';
import { NotificationsService } from '../../notifications/notifications.service';
import { LoggerService } from '../../commons/logger.service';
import { EmailVerificationService } from '../../users/email-verification.service';
import { MfaService } from '../mfa/mfa.service';
import { StepUpStore } from '../mfa/step-up.store';
import { GuestOrderClaims } from '../../guest-checkout/guest-order-claims.service';
import { ReferralsService } from '../../referrals/referrals.service';
import { AttemptCounter } from '../attempts/attempt-counter';
import { MFA_CHALLENGE_ATTEMPTS, tooManyAttempts } from '../attempts/attempt-limits';
import { SignInLockout } from '../attempts/sign-in-lockout.service';
import { SignInAudit } from './sign-in-audit';

const mockUsersService = {
  findUserByEmail: jest.fn(),
  createUserByCredentials: jest.fn(),
  updateLastLogin: jest.fn(),
  findOne: jest.fn(),
};

const mockUsersRepository = {
  findRefreshToken: jest.fn(),
  revokeRefreshToken: jest.fn(),
  revokeRefreshTokensByHash: jest.fn(),
  deleteExpiredRefreshTokens: jest.fn(),
  createRefreshToken: jest.fn(),
  rotateRefreshToken: jest.fn(),
  savePasswordResetToken: jest.fn(),
  findByResetToken: jest.fn(),
  clearPasswordResetToken: jest.fn(),
  update: jest.fn(),
  updateAndRevokeSessions: jest.fn(),
};

const mockHashingService = {
  hash: jest.fn(),
  compare: jest.fn(),
};

const mockJwtService = {
  signAsync: jest.fn(),
  verifyAsync: jest.fn(),
};

const mockJwtConfig = {
  secret: 'test-secret',
  refreshSecret: 'test-refresh-secret',
  resetSecret: 'test-reset-secret',
  audience: 'test-audience',
  issuer: 'test-issuer',
  accessTokenTtl: 3600,
  refreshTokenTtl: 86400,
  resetTokenTtl: 900,
  sessionMaxTtl: 30 * 86400,
};

const mockNotificationsService = {
  sendWelcomeEmail: jest.fn(),
  sendPasswordReset: jest.fn(),
  sendSecurityNotice: jest.fn(),
};

const mockEmailVerificationService = {
  sendSignUpVerification: jest.fn(),
};

const mockLogger = {
  error: jest.fn(),
  warn: jest.fn(),
};

const mockMfaService = {
  verifySecondFactor: jest.fn(),
};

const mockStepUpStore = {
  markVerified: jest.fn(),
};

const mockReferrals = { check: jest.fn(), enter: jest.fn() };

const mockAttempts = { attempt: jest.fn(), clear: jest.fn() };
const mockSignInLockout = { admit: jest.fn(), failed: jest.fn(), succeeded: jest.fn() };

const mockCarts = { mergeGuestCart: jest.fn() };
const mockSignInAudit = { record: jest.fn() };

const mockSessionRevocations = {
  revokeSession: jest.fn(),
  revokeAllSessions: jest.fn(),
  generation: jest.fn().mockResolvedValue(0),
};

const mockGuestOrderClaims = {
  phoneClaimForSignUp: jest.fn(),
  attachToAccount: jest.fn().mockResolvedValue([]),
};

const flushBackgroundWork = () => new Promise((resolve) => setImmediate(resolve));

const baseUser: Partial<User> = {
  id: '1',
  email: 'test@example.com',
  role: Role.USER,
  isActive: true,
  password: 'hashedPass',
};

describe('AuthenticationService', () => {
  let service: AuthenticationService;
  let usersService: jest.Mocked<typeof mockUsersService>;
  let hashingService: jest.Mocked<typeof mockHashingService>;
  let jwtService: jest.Mocked<typeof mockJwtService>;
  let usersRepository: jest.Mocked<typeof mockUsersRepository>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [ConfigModule.forFeature(jwtConfig)],
      providers: [
        AuthenticationService,
        { provide: UsersService, useValue: mockUsersService },
        { provide: UsersRepository, useValue: mockUsersRepository },
        { provide: HashingService, useValue: mockHashingService },
        { provide: JwtService, useValue: mockJwtService },
        { provide: jwtConfig.KEY, useValue: mockJwtConfig },
        { provide: NotificationsService, useValue: mockNotificationsService },
        { provide: LoggerService, useValue: mockLogger },
        { provide: EmailVerificationService, useValue: mockEmailVerificationService },
        { provide: MfaService, useValue: mockMfaService },
        { provide: StepUpStore, useValue: mockStepUpStore },
        { provide: GuestOrderClaims, useValue: mockGuestOrderClaims },
        { provide: ReferralsService, useValue: mockReferrals },
        { provide: AttemptCounter, useValue: mockAttempts },
        { provide: SignInLockout, useValue: mockSignInLockout },
        { provide: SessionRevocations, useValue: mockSessionRevocations },
        { provide: CartService, useValue: mockCarts },
        { provide: SignInAudit, useValue: mockSignInAudit },
      ],
    }).compile();

    service = module.get<AuthenticationService>(AuthenticationService);
    usersService = module.get(UsersService);
    hashingService = module.get(HashingService);
    jwtService = module.get(JwtService);
    usersRepository = module.get(UsersRepository);

    jest.clearAllMocks();
    mockAttempts.attempt.mockResolvedValue({ allowed: true });
    mockSignInLockout.admit.mockImplementation((email: string, ip: string) =>
      Promise.resolve({ email, ip, pairAttemptsLeft: 4 }),
    );
  });

  describe('signUp', () => {
    it('should sign up a new user and return tokens', async () => {
      const input: SignUpInput = { email: 'test@example.com', password: 'password123', name: 'Test' };

      mockUsersService.findUserByEmail.mockResolvedValue(null);
      mockUsersService.createUserByCredentials.mockResolvedValue(baseUser);
      mockJwtService.signAsync.mockResolvedValueOnce('access').mockResolvedValueOnce('refresh');
      mockUsersRepository.deleteExpiredRefreshTokens.mockResolvedValue(undefined);
      mockUsersRepository.createRefreshToken.mockResolvedValue(undefined);
      mockUsersService.updateLastLogin.mockResolvedValue(undefined);

      const result = await service.signUp(input);

      expect(usersService.findUserByEmail).toHaveBeenCalledWith(input.email);
      expect(jwtService.signAsync).toHaveBeenCalledTimes(2);
      expect(usersRepository.createRefreshToken).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ accessToken: 'access', refreshToken: 'refresh' });
    });

    it('emails a verification token instead of the welcome email', async () => {
      mockUsersService.findUserByEmail.mockResolvedValue(null);
      mockUsersService.createUserByCredentials.mockResolvedValue(baseUser);
      mockJwtService.signAsync.mockResolvedValueOnce('access').mockResolvedValueOnce('refresh');

      await service.signUp({ email: 'test@example.com', password: 'Password@1', name: 'Test' });

      expect(mockEmailVerificationService.sendSignUpVerification).toHaveBeenCalledWith(baseUser);
      expect(mockNotificationsService.sendWelcomeEmail).not.toHaveBeenCalled();
    });

    it('should throw ConflictException if user already exists', async () => {
      mockUsersService.findUserByEmail.mockResolvedValue({ id: '1' });

      await expect(service.signUp({ email: 'test@example.com', password: 'p', name: 'T' })).rejects.toMatchObject({
        status: 409,
        response: { extensions: { reason: 'EMAIL_IN_USE' } },
      });
    });

    it("takes over a guest order's verified phone and attaches its guest orders (P6-G.1)", async () => {
      const claim = { phone: '+233244123456', verifiedAt: new Date('2026-12-01T10:00:00Z') };
      mockUsersService.findUserByEmail.mockResolvedValue(null);
      mockGuestOrderClaims.phoneClaimForSignUp.mockResolvedValue(claim);
      mockUsersService.createUserByCredentials.mockResolvedValue(baseUser);
      mockJwtService.signAsync.mockResolvedValueOnce('access').mockResolvedValueOnce('refresh');

      await service.signUp({ email: 'test@example.com', password: 'Password@1', name: 'T', guestOrderToken: 'tok' });

      expect(mockGuestOrderClaims.phoneClaimForSignUp).toHaveBeenCalledWith('tok');
      expect(mockUsersService.createUserByCredentials).toHaveBeenCalledWith(expect.any(Object), claim);
      expect(mockGuestOrderClaims.attachToAccount).toHaveBeenCalledWith(baseUser.id, claim.phone);
    });

    it('creates no account when the guest order token is refused', async () => {
      mockUsersService.findUserByEmail.mockResolvedValue(null);
      mockGuestOrderClaims.phoneClaimForSignUp.mockRejectedValue(new Error('refused'));

      await expect(
        service.signUp({ email: 'test@example.com', password: 'Password@1', name: 'T', guestOrderToken: 'tok' }),
      ).rejects.toThrow('refused');
      expect(mockUsersService.createUserByCredentials).not.toHaveBeenCalled();
    });

    it('claims nothing without a guest order token', async () => {
      mockUsersService.findUserByEmail.mockResolvedValue(null);
      mockUsersService.createUserByCredentials.mockResolvedValue(baseUser);
      mockJwtService.signAsync.mockResolvedValueOnce('access').mockResolvedValueOnce('refresh');

      await service.signUp({ email: 'test@example.com', password: 'Password@1', name: 'T' });

      expect(mockGuestOrderClaims.phoneClaimForSignUp).not.toHaveBeenCalled();
      expect(mockGuestOrderClaims.attachToAccount).not.toHaveBeenCalled();
    });
  });

  describe('signIn', () => {
    it('should sign in successfully and return tokens', async () => {
      const input: SignInInput = { email: 'test@example.com', password: 'password123' };

      mockUsersService.findUserByEmail.mockResolvedValue(baseUser);
      mockHashingService.compare.mockResolvedValue(true);
      mockJwtService.signAsync.mockResolvedValueOnce('access').mockResolvedValueOnce('refresh');
      mockUsersRepository.deleteExpiredRefreshTokens.mockResolvedValue(undefined);
      mockUsersRepository.createRefreshToken.mockResolvedValue(undefined);
      mockUsersService.updateLastLogin.mockResolvedValue(undefined);

      const result = await service.signIn(input);

      expect(hashingService.compare).toHaveBeenCalledWith(input.password, baseUser.password);
      expect(result).toEqual({ accessToken: 'access', refreshToken: 'refresh' });
    });

    it('merges the guest cart sent with the sign-in once the tokens are issued (UAT-034)', async () => {
      const merge = { cartFound: true, lines: [] };
      mockUsersService.findUserByEmail.mockResolvedValue(baseUser);
      mockHashingService.compare.mockResolvedValue(true);
      mockJwtService.signAsync.mockResolvedValueOnce('access').mockResolvedValueOnce('refresh');
      mockCarts.mergeGuestCart.mockResolvedValue(merge);

      const result = await service.signIn({ email: 'test@example.com', password: 'p', guestCartToken: 'gct_x' });

      expect(mockCarts.mergeGuestCart).toHaveBeenCalledWith(baseUser.id, 'gct_x');
      expect(result).toEqual({ accessToken: 'access', refreshToken: 'refresh', guestCartMerge: merge });
    });

    it('leaves the guest cart alone when the sign-in needs a second factor', async () => {
      mockUsersService.findUserByEmail.mockResolvedValue({ ...baseUser, mfaEnabledAt: new Date() });
      mockHashingService.compare.mockResolvedValue(true);
      mockJwtService.signAsync.mockResolvedValue('challenge');

      await expect(
        service.signIn({ email: 'test@example.com', password: 'p', guestCartToken: 'gct_x' }),
      ).rejects.toThrow();
      expect(mockCarts.mergeGuestCart).not.toHaveBeenCalled();
    });

    it('answers an unknown email exactly like a wrong password, after comparing against a dummy hash', async () => {
      mockUsersService.findUserByEmail.mockResolvedValue(null);
      mockHashingService.hash.mockResolvedValue('dummy-hash');
      mockHashingService.compare.mockResolvedValue(false);

      await expect(service.signIn({ email: 'x@x.com', password: 'p' })).rejects.toThrow('Invalid email or password');
      expect(hashingService.compare).toHaveBeenCalledWith('p', 'dummy-hash');
    });

    it('compares against the dummy hash for an account without a password (social sign-in only)', async () => {
      mockUsersService.findUserByEmail.mockResolvedValue({ ...baseUser, password: null });
      mockHashingService.hash.mockResolvedValue('dummy-hash');
      mockHashingService.compare.mockResolvedValue(true);

      await expect(service.signIn({ email: baseUser.email!, password: 'p' })).rejects.toThrow(
        'Invalid email or password',
      );
      expect(hashingService.compare).toHaveBeenCalledWith('p', 'dummy-hash');
    });

    it('admits every attempt per email and client address, known email or not, and refuses without checking', async () => {
      mockSignInLockout.admit.mockRejectedValue(tooManyAttempts(600));

      const error = await service
        .signIn({ email: 'x@x.com', password: 'p' }, { ip: '198.51.100.4' })
        .catch((e: unknown) => e);

      expect(mockSignInLockout.admit).toHaveBeenCalledWith('x@x.com', '198.51.100.4');
      expect((error as HttpException).getStatus()).toBe(429);
      expect((error as HttpException).getResponse()).toMatchObject({
        extensions: { reason: 'TOO_MANY_ATTEMPTS', retryAfterSeconds: 600 },
      });
      expect(usersService.findUserByEmail).not.toHaveBeenCalled();
      expect(hashingService.compare).not.toHaveBeenCalled();
    });

    it('records a wrong password as a failure (naming the holder, or none) and a right one as a success', async () => {
      mockUsersService.findUserByEmail.mockResolvedValueOnce(baseUser).mockResolvedValueOnce(null);
      mockUsersService.findUserByEmail.mockResolvedValue(baseUser);
      mockHashingService.hash.mockResolvedValue('dummy-hash');
      mockHashingService.compare.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      mockJwtService.signAsync.mockResolvedValue('token');
      const ticket = { email: baseUser.email, ip: '198.51.100.4', pairAttemptsLeft: 4 };

      await expect(
        service.signIn({ email: baseUser.email!, password: 'wrong' }, { ip: '198.51.100.4' }),
      ).rejects.toThrow('Invalid email or password');
      expect(mockSignInLockout.failed).toHaveBeenLastCalledWith(ticket, baseUser);
      await expect(
        service.signIn({ email: baseUser.email!, password: 'wrong' }, { ip: '198.51.100.4' }),
      ).rejects.toThrow('Invalid email or password');
      expect(mockSignInLockout.failed).toHaveBeenLastCalledWith(ticket, null);
      expect(mockSignInLockout.succeeded).not.toHaveBeenCalled();
      await service.signIn({ email: baseUser.email!, password: 'right' }, { ip: '198.51.100.4' });
      expect(mockSignInLockout.succeeded).toHaveBeenCalledWith(ticket);
    });

    it('audits the wrong password of an account and the sign-in, never for an unknown email (UAT-120)', async () => {
      const client = { ip: '198.51.100.4', userAgent: 'Firefox' };
      mockUsersService.findUserByEmail.mockResolvedValueOnce(baseUser).mockResolvedValueOnce(null);
      mockUsersService.findUserByEmail.mockResolvedValue(baseUser);
      mockHashingService.hash.mockResolvedValue('dummy-hash');
      mockHashingService.compare.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      mockJwtService.signAsync.mockResolvedValue('token');

      await expect(service.signIn({ email: baseUser.email!, password: 'wrong' }, client)).rejects.toThrow();
      await expect(service.signIn({ email: 'nobody@example.com', password: 'wrong' }, client)).rejects.toThrow();
      await service.signIn({ email: baseUser.email!, password: 'right' }, client);

      expect(mockSignInAudit.record.mock.calls).toEqual([
        ['1', 'SIGN_IN_FAILED', { method: 'PASSWORD', reason: 'WRONG_PASSWORD', client }],
        ['1', 'SIGN_IN', { method: 'PASSWORD', secondFactor: false, client }],
      ]);
      expect(JSON.stringify(mockSignInAudit.record.mock.calls)).not.toMatch(/wrong|right|token/);
    });

    it('refuses an inactive (archived) account with ACCOUNT_INACTIVE only once the password is right', async () => {
      mockUsersService.findUserByEmail.mockResolvedValue({ ...baseUser, isActive: false });
      mockHashingService.compare.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

      await expect(service.signIn({ email: baseUser.email!, password: 'wrong' })).rejects.toThrow(
        'Invalid email or password',
      );
      const error = await service.signIn({ email: baseUser.email!, password: 'right' }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(UnauthorizedException);
      expect((error as UnauthorizedException).getResponse()).toMatchObject({
        extensions: { reason: 'ACCOUNT_INACTIVE' },
      });
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });

    it('refuses an inactive account before handing out an MFA challenge, and on social sign-in', async () => {
      const archived = { ...baseUser, isActive: false, mfaEnabledAt: new Date() } as User;

      await expect(service.generateTokens(archived)).rejects.toMatchObject({
        response: { extensions: { reason: 'ACCOUNT_INACTIVE' } },
      });
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });

    it('gives every token a unique jwtid so same-second tokens never collide', async () => {
      mockUsersService.findUserByEmail.mockResolvedValue(baseUser);
      mockHashingService.compare.mockResolvedValue(true);
      mockJwtService.signAsync.mockResolvedValue('token');
      mockUsersRepository.deleteExpiredRefreshTokens.mockResolvedValue(undefined);
      mockUsersRepository.createRefreshToken.mockResolvedValue(undefined);
      mockUsersService.updateLastLogin.mockResolvedValue(undefined);

      await service.signIn({ email: baseUser.email!, password: 'correct' });
      await service.signIn({ email: baseUser.email!, password: 'correct' });

      const jwtIds = jwtService.signAsync.mock.calls.map(([, options]) => (options as { jwtid?: string }).jwtid);
      expect(jwtIds).toHaveLength(4);
      jwtIds.forEach((id) => expect(id).toEqual(expect.any(String)));
      expect(new Set(jwtIds).size).toBe(4);
    });
  });

  describe('refreshToken', () => {
    const rawToken = 'valid-refresh-token';
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const nowSeconds = () => Math.floor(Date.now() / 1000);

    const arrangeValidRefresh = (payload: Record<string, unknown>, outcome: string) => {
      mockJwtService.verifyAsync.mockResolvedValue({ sub: '1', iat: nowSeconds(), ...payload });
      mockUsersService.findOne.mockResolvedValue(baseUser);
      mockJwtService.signAsync.mockResolvedValueOnce('new-access').mockResolvedValueOnce('new-refresh');
      mockUsersRepository.rotateRefreshToken.mockResolvedValue(outcome);
      mockUsersService.updateLastLogin.mockResolvedValue(undefined);
    };

    it('rotates the presented token and returns a new token pair', async () => {
      arrangeValidRefresh({ sessionStart: nowSeconds() }, 'rotated');

      const result = await service.refreshToken({ refreshToken: rawToken });

      expect(usersRepository.rotateRefreshToken).toHaveBeenCalledWith(
        tokenHash,
        baseUser.id,
        createHash('sha256').update('new-refresh').digest('hex'),
        expect.any(Date),
      );
      expect(result).toEqual({ accessToken: 'new-access', refreshToken: 'new-refresh' });
    });

    it('carries the original session start into the new refresh token', async () => {
      const sessionStart = nowSeconds() - 3 * 86400;
      arrangeValidRefresh({ sessionStart }, 'rotated');

      await service.refreshToken({ refreshToken: rawToken });

      const [refreshPayload] = jwtService.signAsync.mock.calls[1];
      expect(refreshPayload).toEqual(expect.objectContaining({ sub: '1', sessionStart }));
    });

    it('uses the issue time as the session start for tokens issued without one', async () => {
      const iat = nowSeconds() - 600;
      arrangeValidRefresh({ iat }, 'rotated');

      await service.refreshToken({ refreshToken: rawToken });

      const [refreshPayload] = jwtService.signAsync.mock.calls[1];
      expect(refreshPayload).toEqual(expect.objectContaining({ sessionStart: iat }));
    });

    it('rejects a session older than the absolute lifetime without rotating', async () => {
      mockJwtService.verifyAsync.mockResolvedValue({
        sub: '1',
        sessionStart: nowSeconds() - mockJwtConfig.sessionMaxTtl - 1,
      });

      await expect(service.refreshToken({ refreshToken: rawToken })).rejects.toThrow('Session has expired');
      expect(usersRepository.rotateRefreshToken).not.toHaveBeenCalled();
    });

    it('caps the new refresh token at the time left in the session', async () => {
      const secondsLeft = 600;
      arrangeValidRefresh({ sessionStart: nowSeconds() - mockJwtConfig.sessionMaxTtl + secondsLeft }, 'rotated');

      await service.refreshToken({ refreshToken: rawToken });

      const [, refreshOptions] = jwtService.signAsync.mock.calls[1];
      const refreshTtl = (refreshOptions as { expiresIn: number }).expiresIn;
      expect(refreshTtl).toBeLessThanOrEqual(secondsLeft);
      expect(refreshTtl).toBeGreaterThan(secondsLeft - 5);
      const [, , , expiresAt] = usersRepository.rotateRefreshToken.mock.calls[0];
      expect((expiresAt as Date).getTime()).toBeLessThanOrEqual(Date.now() + secondsLeft * 1000);
    });

    it('rejects a reused token, ends its session and every access token of the user, and logs the reuse', async () => {
      arrangeValidRefresh({ sessionStart: nowSeconds(), sid: 'session-1' }, 'reused');

      await expect(service.refreshToken({ refreshToken: rawToken })).rejects.toThrow(
        'Invalid or expired refresh token',
      );
      expect(mockSessionRevocations.revokeSession).toHaveBeenCalledWith('session-1');
      expect(mockSessionRevocations.revokeAllSessions).toHaveBeenCalledWith('1');
      expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('reuse'), AuthenticationService.name);
      expect(usersService.updateLastLogin).not.toHaveBeenCalled();
    });

    it('rejects a token that is unknown or expired in the database', async () => {
      arrangeValidRefresh({ sessionStart: nowSeconds() }, 'invalid');

      await expect(service.refreshToken({ refreshToken: rawToken })).rejects.toThrow(
        'Invalid or expired refresh token',
      );
      expect(mockLogger.warn).not.toHaveBeenCalled();
    });

    it('names the reason of each refusal', async () => {
      for (const [outcome, reason] of [
        ['reused', 'REFRESH_TOKEN_REUSED'],
        ['revoked', 'REFRESH_TOKEN_REVOKED'],
        ['invalid', 'INVALID_REFRESH_TOKEN'],
      ]) {
        arrangeValidRefresh({ sessionStart: nowSeconds() }, outcome);

        await expect(service.refreshToken({ refreshToken: rawToken })).rejects.toMatchObject({
          status: 401,
          response: { extensions: { reason } },
        });
      }
    });

    it('refuses a signed-out token without ending any other session (UAT-127)', async () => {
      arrangeValidRefresh({ sessionStart: nowSeconds(), sid: 'session-1' }, 'revoked');

      await expect(service.refreshToken({ refreshToken: rawToken })).rejects.toThrow(
        'Invalid or expired refresh token',
      );
      expect(mockSessionRevocations.revokeSession).not.toHaveBeenCalled();
      expect(mockSessionRevocations.revokeAllSessions).not.toHaveBeenCalled();
      expect(mockLogger.warn).not.toHaveBeenCalled();
    });

    it('answers a retryable SERVICE_UNAVAILABLE when the database is too busy to rotate (UAT-132)', async () => {
      arrangeValidRefresh({ sessionStart: nowSeconds(), sid: 'session-1' }, 'rotated');
      mockUsersRepository.rotateRefreshToken.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Transaction already closed', { code: 'P2028', clientVersion: '7' }),
      );

      await expect(service.refreshToken({ refreshToken: rawToken })).rejects.toMatchObject({
        status: 503,
        response: { extensions: { reason: 'REFRESH_UNAVAILABLE' } },
      });
      expect(mockSessionRevocations.revokeAllSessions).not.toHaveBeenCalled();
    });

    it('lets any other failure through unchanged', async () => {
      arrangeValidRefresh({ sessionStart: nowSeconds() }, 'rotated');
      const failure = new Error('boom');
      mockUsersRepository.rotateRefreshToken.mockRejectedValue(failure);

      await expect(service.refreshToken({ refreshToken: rawToken })).rejects.toBe(failure);
    });

    it('should throw if user is inactive', async () => {
      mockJwtService.verifyAsync.mockResolvedValue({ sub: '1', iat: nowSeconds() });
      mockUsersService.findOne.mockResolvedValue({ ...baseUser, isActive: false });

      await expect(service.refreshToken({ refreshToken: 'token' })).rejects.toMatchObject({
        response: { extensions: { reason: 'ACCOUNT_INACTIVE' } },
      });
    });

    it('should throw if JWT verification fails', async () => {
      mockJwtService.verifyAsync.mockRejectedValue(new Error('jwt expired'));

      await expect(service.refreshToken({ refreshToken: 'bad-token' })).rejects.toThrow(
        'Invalid or expired refresh token',
      );
    });
  });

  describe('signOut', () => {
    it("revokes the refresh token and ends the caller's session, so its access token stops working", async () => {
      mockUsersRepository.revokeRefreshTokensByHash.mockResolvedValue(undefined);

      const result = await service.signOut('some-refresh-token', 'session-1', 'u1', { ip: '203.0.113.7' });

      expect(usersRepository.revokeRefreshTokensByHash).toHaveBeenCalledWith(
        createHash('sha256').update('some-refresh-token').digest('hex'),
      );
      expect(mockSessionRevocations.revokeSession).toHaveBeenCalledWith('session-1');
      expect(mockSignInAudit.record).toHaveBeenCalledWith('u1', 'SIGN_OUT', { client: { ip: '203.0.113.7' } });
      expect(result).toBe(true);
    });

    it('should return true even if the token is not found (idempotent)', async () => {
      mockUsersRepository.revokeRefreshTokensByHash.mockResolvedValue(undefined);

      const result = await service.signOut('unknown-token', undefined, 'u1');

      expect(result).toBe(true);
    });
  });

  describe('forgotPassword', () => {
    it('responds before the account lookup finishes, so response time cannot reveal whether the email exists', async () => {
      mockUsersService.findUserByEmail.mockReturnValue(new Promise(() => undefined));

      await expect(service.forgotPassword(baseUser.email!)).resolves.toBe(true);
      expect(mockNotificationsService.sendPasswordReset).not.toHaveBeenCalled();
    });

    it('returns the same result for a known and an unknown email', async () => {
      mockUsersService.findUserByEmail.mockResolvedValueOnce(baseUser).mockResolvedValueOnce(null);
      mockJwtService.signAsync.mockResolvedValueOnce('reset-token');

      const known = await service.forgotPassword(baseUser.email!);
      const unknown = await service.forgotPassword('unknown@example.com');

      expect(known).toEqual(unknown);
    });

    it('stores a hashed reset token and emails the token when the account exists', async () => {
      mockUsersService.findUserByEmail.mockResolvedValue(baseUser);
      mockJwtService.signAsync.mockResolvedValueOnce('reset-token');
      mockUsersRepository.savePasswordResetToken.mockResolvedValue(undefined);

      await service.forgotPassword(baseUser.email!);
      await flushBackgroundWork();

      expect(usersRepository.savePasswordResetToken).toHaveBeenCalledWith(
        baseUser.id,
        createHash('sha256').update('reset-token').digest('hex'),
        expect.any(Date),
      );
      expect(mockNotificationsService.sendPasswordReset).toHaveBeenCalledWith(
        baseUser.id,
        baseUser.email,
        'reset-token',
      );
    });

    it('issues nothing when the email has no account', async () => {
      mockUsersService.findUserByEmail.mockResolvedValue(null);

      await service.forgotPassword('unknown@example.com');
      await flushBackgroundWork();

      expect(jwtService.signAsync).not.toHaveBeenCalled();
      expect(usersRepository.savePasswordResetToken).not.toHaveBeenCalled();
      expect(mockNotificationsService.sendPasswordReset).not.toHaveBeenCalled();
    });

    it('logs a failure in the background work without the email address', async () => {
      mockUsersService.findUserByEmail.mockRejectedValue(new Error('database unavailable'));

      await expect(service.forgotPassword(baseUser.email!)).resolves.toBe(true);
      await flushBackgroundWork();

      expect(mockLogger.error).toHaveBeenCalledWith(
        'Password reset request failed',
        expect.stringContaining('database unavailable'),
        AuthenticationService.name,
      );
      expect(JSON.stringify(mockLogger.error.mock.calls)).not.toContain(baseUser.email);
    });
  });

  describe('resetPassword', () => {
    it('should reset password with a valid token', async () => {
      mockJwtService.verifyAsync.mockResolvedValue({ sub: '1', purpose: 'password-reset' });
      mockUsersRepository.findByResetToken = jest.fn().mockResolvedValue(baseUser);
      mockHashingService.hash.mockResolvedValue('newHashedPass');
      mockUsersRepository.updateAndRevokeSessions.mockResolvedValue({ ...baseUser, password: 'newHashedPass' });
      mockUsersRepository.clearPasswordResetToken = jest.fn().mockResolvedValue(undefined);

      const result = await service.resetPassword('valid-token', 'NewPass123');

      expect(result).toBe(true);
      expect(mockUsersRepository.updateAndRevokeSessions).toHaveBeenCalledWith(baseUser.id, {
        password: 'newHashedPass',
      });
      expect(mockSessionRevocations.revokeAllSessions).toHaveBeenCalledWith(baseUser.id);
      expect(mockNotificationsService.sendSecurityNotice).toHaveBeenCalledWith(
        baseUser.id,
        baseUser.email,
        'PASSWORD_RESET',
      );
    });

    it('should throw UnauthorizedException when token verification fails', async () => {
      mockJwtService.verifyAsync.mockRejectedValue(new Error('jwt expired'));

      await expect(service.resetPassword('bad-token', 'NewPass123')).rejects.toThrow(UnauthorizedException);
    });

    it('should throw UnauthorizedException when reset token not found in DB', async () => {
      mockJwtService.verifyAsync.mockResolvedValue({ sub: '1', purpose: 'password-reset' });
      mockUsersRepository.findByResetToken = jest.fn().mockResolvedValue(null);

      await expect(service.resetPassword('stale-token', 'NewPass123')).rejects.toThrow(
        'Invalid or expired reset token',
      );
    });
  });

  describe('generateTokens', () => {
    it('should generate tokens, save hash, and update last login', async () => {
      mockJwtService.signAsync.mockResolvedValueOnce('access').mockResolvedValueOnce('refresh');
      mockUsersRepository.deleteExpiredRefreshTokens.mockResolvedValue(undefined);
      mockUsersRepository.createRefreshToken.mockResolvedValue(undefined);
      mockUsersService.updateLastLogin.mockResolvedValue(undefined);

      const result = await service.generateTokens(baseUser as User);

      expect(jwtService.signAsync).toHaveBeenCalledTimes(2);
      expect(usersRepository.createRefreshToken).toHaveBeenCalledTimes(1);
      expect(usersService.updateLastLogin).toHaveBeenCalledWith(baseUser.id);
      expect(result).toEqual({ accessToken: 'access', refreshToken: 'refresh' });
    });

    it('starts a new session: the refresh token carries the current time as sessionStart', async () => {
      mockJwtService.signAsync.mockResolvedValue('token');
      const before = Math.floor(Date.now() / 1000);

      await service.generateTokens(baseUser as User);

      const [refreshPayload] = jwtService.signAsync.mock.calls[1];
      const { sessionStart } = refreshPayload as { sessionStart: number };
      expect(sessionStart).toBeGreaterThanOrEqual(before);
      expect(sessionStart).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
    });
  });

  describe('two-factor sign-in', () => {
    const mfaUser = { ...baseUser, mfaEnabledAt: new Date() } as User;
    const reasonOf = (error: unknown) =>
      ((error as UnauthorizedException).getResponse() as { extensions: { reason: string; mfaChallenge: string } })
        .extensions;

    it('demands the second factor instead of issuing tokens, with a short-lived challenge', async () => {
      mockJwtService.signAsync.mockResolvedValue('challenge-token');

      const error = await service.generateTokens(mfaUser).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(UnauthorizedException);
      expect(reasonOf(error)).toEqual({ reason: 'MFA_REQUIRED', mfaChallenge: 'challenge-token' });
      const [payload, options] = jwtService.signAsync.mock.calls[0];
      expect(payload).toEqual({ sub: '1', purpose: 'mfa-challenge' });
      expect(options).toEqual(expect.objectContaining({ expiresIn: 300 }));
      // Never signed with the access-token secret, so a challenge is not an access token.
      expect((options as { secret: string }).secret).not.toBe(mockJwtConfig.secret);
      expect(usersRepository.createRefreshToken).not.toHaveBeenCalled();
    });

    it('applies to password sign-in', async () => {
      mockUsersService.findUserByEmail.mockResolvedValue(mfaUser);
      mockHashingService.compare.mockResolvedValue(true);
      mockJwtService.signAsync.mockResolvedValue('challenge-token');

      await expect(service.signIn({ email: 'test@example.com', password: 'pw' } as SignInInput)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(usersRepository.createRefreshToken).not.toHaveBeenCalled();
    });

    it('completes with a valid code: tokens share a new session id that counts as verified for step-up', async () => {
      mockJwtService.verifyAsync.mockResolvedValue({ sub: '1', purpose: 'mfa-challenge' });
      mockUsersService.findOne.mockResolvedValue(mfaUser);
      mockMfaService.verifySecondFactor.mockResolvedValue('totp');
      mockJwtService.signAsync.mockResolvedValueOnce('access').mockResolvedValueOnce('refresh');

      const result = await service.completeMfaSignIn('challenge', '123456');

      expect(result).toEqual({ accessToken: 'access', refreshToken: 'refresh' });
      expect(mockMfaService.verifySecondFactor).toHaveBeenCalledWith('1', '123456');
      const [[accessPayload], [refreshPayload]] = jwtService.signAsync.mock.calls as [{ sid: string }][];
      expect(accessPayload.sid).toEqual(expect.any(String));
      expect(refreshPayload.sid).toBe(accessPayload.sid);
      expect(mockStepUpStore.markVerified).toHaveBeenCalledWith('1', accessPayload.sid, expect.any(Number));
      expect(mockSignInAudit.record).toHaveBeenCalledWith('1', 'SIGN_IN', { secondFactor: true, client: {} });
    });

    it('rejects a wrong code without issuing tokens', async () => {
      mockJwtService.verifyAsync.mockResolvedValue({ sub: '1', purpose: 'mfa-challenge' });
      mockUsersService.findOne.mockResolvedValue(mfaUser);
      mockMfaService.verifySecondFactor.mockResolvedValue(null);

      await expect(service.completeMfaSignIn('challenge', '000000', undefined, { ip: '203.0.113.7' })).rejects.toThrow(
        'Invalid two-factor code',
      );
      expect(jwtService.signAsync).not.toHaveBeenCalled();
      expect(mockSignInAudit.record).toHaveBeenCalledWith('1', 'SIGN_IN_FAILED', {
        reason: 'WRONG_SECOND_FACTOR',
        client: { ip: '203.0.113.7' },
      });
    });

    it('rejects an invalid challenge, another kind of token and an account that is inactive or without MFA', async () => {
      mockJwtService.verifyAsync.mockRejectedValueOnce(new Error('jwt expired'));
      await expect(service.completeMfaSignIn('expired', '123456')).rejects.toThrow('Invalid or expired challenge');

      mockJwtService.verifyAsync.mockResolvedValueOnce({ sub: '1', purpose: 'password-reset' });
      await expect(service.completeMfaSignIn('reset-token', '123456')).rejects.toThrow('Invalid or expired challenge');

      mockJwtService.verifyAsync.mockResolvedValue({ sub: '1', purpose: 'mfa-challenge' });
      mockUsersService.findOne.mockResolvedValueOnce({ ...mfaUser, isActive: false });
      await expect(service.completeMfaSignIn('c', '123456')).rejects.toMatchObject({
        response: { extensions: { reason: 'ACCOUNT_INACTIVE' } },
      });
      mockUsersService.findOne.mockResolvedValueOnce({ ...mfaUser, mfaEnabledAt: null });
      await expect(service.completeMfaSignIn('c', '123456')).rejects.toThrow(UnauthorizedException);
      expect(mockMfaService.verifySecondFactor).not.toHaveBeenCalled();
    });

    it('counts each code against the challenge and voids it once its attempts are used up', async () => {
      mockJwtService.verifyAsync.mockResolvedValue({ sub: '1', purpose: 'mfa-challenge', jti: 'challenge-1' });
      mockUsersService.findOne.mockResolvedValue(mfaUser);
      mockAttempts.attempt.mockResolvedValue({ allowed: false, retryAfterSeconds: 200 });

      await expect(service.completeMfaSignIn('challenge', '123456')).rejects.toThrow('Invalid or expired challenge');
      expect(mockAttempts.attempt).toHaveBeenCalledWith(MFA_CHALLENGE_ATTEMPTS, 'challenge-1');
      expect(mockMfaService.verifySecondFactor).not.toHaveBeenCalled();
    });

    it('does not mark a password-only session as verified', async () => {
      mockJwtService.signAsync.mockResolvedValue('token');

      await service.generateTokens(baseUser as User);

      expect(mockStepUpStore.markVerified).not.toHaveBeenCalled();
    });
  });

  describe('session ids', () => {
    it('keeps the session id across refresh', async () => {
      mockJwtService.verifyAsync.mockResolvedValue({
        sub: '1',
        sessionStart: Math.floor(Date.now() / 1000),
        sid: 'sess-1',
      });
      mockUsersService.findOne.mockResolvedValue(baseUser);
      mockUsersRepository.rotateRefreshToken.mockResolvedValue('rotated');
      mockJwtService.signAsync.mockResolvedValue('token');

      await service.refreshToken({ refreshToken: 'raw' });

      const [[accessPayload], [refreshPayload]] = jwtService.signAsync.mock.calls as [{ sid: string }][];
      expect(accessPayload.sid).toBe('sess-1');
      expect(refreshPayload.sid).toBe('sess-1');
    });
  });
});
