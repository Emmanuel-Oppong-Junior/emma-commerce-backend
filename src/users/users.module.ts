import { Module } from '@nestjs/common';
import { UsersService } from './users.service';
import { UsersResolver } from './users.resolver';
import { CommonsModule } from '../commons/commons.module';
import { HashingService } from '../iam/hashing/hashing.service';
import { BcryptService } from '../iam/hashing/bcrypt.service';
import { UsersRepository } from './users.repository';
import { AddressesLoader } from './loaders/addresses.loader';
import { OrdersLoader } from './loaders/orders.loader';
import { UsersLoader } from './loaders/users.loader';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { EmailVerificationService } from './email-verification.service';
import { StaffRepository } from './staff/staff.repository';
import { StaffService } from './staff/staff.service';
import { StaffResolver, UserStaffFieldsResolver } from './staff/staff.resolver';
import { StaffRolesLoader } from './staff/staff-roles.loader';
import { ConfigModule } from '@nestjs/config';
import jwtConfig from '../iam/config/jwt.config';
import { SessionRevocations } from '../iam/authentication/session-revocations';

@Module({
  imports: [CommonsModule, PrismaModule, NotificationsModule, ConfigModule.forFeature(jwtConfig)],
  providers: [
    UsersResolver,
    UsersService,
    UsersRepository,
    EmailVerificationService,
    { provide: HashingService, useClass: BcryptService },
    AddressesLoader,
    OrdersLoader,
    UsersLoader,
    StaffRepository,
    StaffService,
    StaffResolver,
    UserStaffFieldsResolver,
    StaffRolesLoader,
    SessionRevocations,
  ],
  exports: [UsersService, UsersRepository, UsersLoader, EmailVerificationService, SessionRevocations],
})
export class UsersModule {}
