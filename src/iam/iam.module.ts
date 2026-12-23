import { Module } from '@nestjs/common';
import { AuthenticationService } from './authentication/authentication.service';
import { BcryptService } from './hashing/bcrypt.service';
import { HashingService } from './hashing/hashing.service';
import { JwtModule } from '@nestjs/jwt';
import jwtConfig from './config/jwt.config';
import { UsersModule } from '../users/users.module';
import { ConfigModule } from '@nestjs/config';
import { AuthenticationResolver } from './authentication/authentication.resolver';
import { GoogleAuthenticationService } from './authentication/social/google-authentication.service';
import { FacebookAuthenticationService } from './authentication/social/facebook-authentication.service';
import { APP_GUARD } from '@nestjs/core';
import { AccessTokenGuard } from './authentication/guards/access-token.guard';
import { AuthenticationGuard } from './authentication/guards/authentication.guard';
import { AuthorizationGuard } from './authorization/authorization.guard';
import { NotificationsModule } from '../notifications/notifications.module';
import { CommonsModule } from '../commons/commons.module';
import { MfaService } from './mfa/mfa.service';
import { MfaRepository } from './mfa/mfa.repository';
import { MfaResolver } from './mfa/mfa.resolver';
import { StepUpStore } from './mfa/step-up.store';
import { AttemptCounter } from './attempts/attempt-counter';
import { SignInLockout } from './attempts/sign-in-lockout.service';
import { LockoutNotices } from './attempts/lockout-notices';
import { SignInAudit } from './authentication/sign-in-audit';
import { GuestOrderClaimsModule } from '../guest-checkout/guest-order-claims.service';
import { ReferralsModule } from '../referrals/referrals.module';
import { CartModule } from '../cart/cart.module';

@Module({
  imports: [
    JwtModule.registerAsync(jwtConfig.asProvider()),
    UsersModule,
    ConfigModule.forFeature(jwtConfig),
    NotificationsModule,
    CommonsModule,
    GuestOrderClaimsModule,
    ReferralsModule,
    CartModule,
  ],
  providers: [
    AuthenticationService,
    { provide: HashingService, useClass: BcryptService },
    AuthenticationResolver,
    GoogleAuthenticationService,
    FacebookAuthenticationService,
    AccessTokenGuard,
    MfaService,
    MfaRepository,
    MfaResolver,
    StepUpStore,
    AttemptCounter,
    SignInLockout,
    LockoutNotices,
    SignInAudit,
    {
      provide: APP_GUARD,
      useClass: AuthenticationGuard,
    },
    {
      provide: APP_GUARD,
      useClass: AuthorizationGuard,
    },
  ],
  controllers: [],
})
export class IamModule {}
// Note: UsersRepository is exported from UsersModule and injected into AuthenticationService.
