import { Args, Context, Mutation, Resolver } from '@nestjs/graphql';
import { Request } from 'express';
import { AuthEntity } from './entities/auth.entity';
import { SignUpInput } from './dto/sign-up.input';
import { AuthenticationService } from './authentication.service';
import { SignInInput } from './dto/sign-in.input';
import { RefreshTokenInput } from './dto/refresh-token.input';
import { SignOutInput } from './dto/sign-out.input';
import { SocialLoginInput } from './dto/social-login.input';
import { ForgotPasswordInput } from './dto/forgot-password.input';
import { ResetPasswordInput } from './dto/reset-password.input';
import { AuthType } from './enums/auth-type.enum';
import { Auth } from './decorators/auth.decorator';
import { GoogleAuthenticationService } from './social/google-authentication.service';
import { FacebookAuthenticationService } from './social/facebook-authentication.service';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { trackForgotPasswordByEmail } from './forgot-password-email.tracker';
import { VerifyEmailInput } from './dto/verify-email.input';
import { EmailVerificationService } from '../../users/email-verification.service';
import { ActiveUser } from './decorators/active-user.decorator';
import { ActiveSession } from './decorators/active-session.decorator';
import { signInClient } from './sign-in-audit';
import { CompleteMfaSignInInput } from '../mfa/mfa.entities';
import { MFA_THROTTLE } from '../mfa/mfa.resolver';

// Per IP and operation. Shared networks (offices, campuses, carrier NAT) put many people behind one address, so this
// stays loose; the per email and address lockout and the across-address wait (SignInLockout) stop password guessing.
const ACCOUNT_ENTRY_THROTTLE = { auth: { ttl: 60000, limit: 20 } };
const HOUR = 3600000;
// UAT-116: per IP only against floods; the tight limits count per email address, account or unguessable token.
export const EMAIL_THROTTLES = {
  forgotPassword: {
    forgotPassword: { ttl: HOUR, limit: 20 },
    forgotPasswordEmail: { ttl: HOUR, limit: 3, getTracker: trackForgotPasswordByEmail },
  },
  resetPassword: { passwordReset: { ttl: HOUR, limit: 20 } },
  // EmailVerificationService also sends at most one email a minute per account.
  resendVerificationEmail: { verificationEmail: { ttl: HOUR, limit: 30 } },
};

@Auth(AuthType.None)
@Resolver(() => AuthEntity)
export class AuthenticationResolver {
  constructor(
    private readonly authService: AuthenticationService,
    private readonly googleAuthService: GoogleAuthenticationService,
    private readonly facebookAuthService: FacebookAuthenticationService,
    private readonly emailVerificationService: EmailVerificationService,
  ) {}

  @Throttle(ACCOUNT_ENTRY_THROTTLE)
  @Mutation(() => AuthEntity, {
    description: 'Register a new user with email and password',
  })
  signUp(@Args('input', { type: () => SignUpInput }) input: SignUpInput) {
    return this.authService.signUp(input);
  }

  @Throttle(ACCOUNT_ENTRY_THROTTLE)
  @Mutation(() => AuthEntity, {
    description: 'Sign in an existing user with email and password',
  })
  signIn(@Args('input', { type: () => SignInInput }) input: SignInInput, @Context('req') req: Request) {
    return this.authService.signIn(input, signInClient(req));
  }

  @Throttle(MFA_THROTTLE)
  @Mutation(() => AuthEntity, {
    description:
      'Finish a sign-in that failed with extensions.reason MFA_REQUIRED, using its extensions.mfaChallenge and an authenticator or recovery code',
  })
  completeMfaSignIn(
    @Args('input', { type: () => CompleteMfaSignInInput }) input: CompleteMfaSignInInput,
    @Context('req') req: Request,
  ) {
    return this.authService.completeMfaSignIn(input.challenge, input.code, input.guestCartToken, signInClient(req));
  }

  @SkipThrottle() //already gated by refresh token validity, no need for additional throttling
  @Mutation(() => AuthEntity, {
    description: 'Refresh access and refresh tokens using a valid refresh token',
  })
  refreshToken(@Args('input', { type: () => RefreshTokenInput }) input: RefreshTokenInput) {
    return this.authService.refreshToken(input);
  }

  @SkipThrottle()
  @Auth(AuthType.Bearer)
  @Mutation(() => Boolean, {
    description:
      "Revoke the provided refresh token and end the caller's session: its access token stops working at once",
  })
  signOut(
    @Args('input', { type: () => SignOutInput }) input: SignOutInput,
    @ActiveSession() sessionId: string | undefined,
    @ActiveUser('id') userId: string,
    @Context('req') req: Request,
  ) {
    return this.authService.signOut(input.refreshToken, sessionId, userId, signInClient(req));
  }

  @Throttle(ACCOUNT_ENTRY_THROTTLE)
  @Mutation(() => AuthEntity, { description: 'Sign in or register with a Google ID token' })
  signInWithGoogle(
    @Args('input', { type: () => SocialLoginInput }) input: SocialLoginInput,
    @Context('req') req: Request,
  ) {
    return this.googleAuthService.authenticate(input.token, signInClient(req));
  }

  @Throttle(ACCOUNT_ENTRY_THROTTLE)
  @Mutation(() => AuthEntity, { description: 'Sign in or register with a Facebook access token' })
  signInWithFacebook(
    @Args('input', { type: () => SocialLoginInput }) input: SocialLoginInput,
    @Context('req') req: Request,
  ) {
    return this.facebookAuthService.authenticate(input.token, signInClient(req));
  }

  @Throttle(EMAIL_THROTTLES.forgotPassword)
  @Mutation(() => Boolean, { description: 'Request a password reset email' })
  forgotPassword(@Args('input', { type: () => ForgotPasswordInput }) input: ForgotPasswordInput) {
    return this.authService.forgotPassword(input.email);
  }

  @Throttle(EMAIL_THROTTLES.resetPassword)
  @Mutation(() => Boolean, { description: 'Reset password using a valid reset token' })
  resetPassword(@Args('input', { type: () => ResetPasswordInput }) input: ResetPasswordInput) {
    return this.authService.resetPassword(input.resetToken, input.newPassword);
  }

  @Throttle({ auth: { ttl: 60000, limit: 10 } })
  @Mutation(() => Boolean, {
    description:
      'Verify an email address with the token from the verification email. Completes a pending email change (signing the user out everywhere) if one is in progress.',
  })
  verifyEmail(@Args('input', { type: () => VerifyEmailInput }) input: VerifyEmailInput) {
    return this.emailVerificationService.verify(input.token);
  }

  @Throttle(EMAIL_THROTTLES.resendVerificationEmail)
  @Auth(AuthType.Bearer)
  @Mutation(() => Boolean, {
    description:
      'Send a new verification email to the signed-in user: to the pending new email if a change is in progress, otherwise to the unverified current email',
  })
  resendVerificationEmail(@ActiveUser('id') userId: string) {
    return this.emailVerificationService.resend(userId);
  }
}
