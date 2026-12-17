import { Module } from '@nestjs/common';
import { CommonsModule } from '../commons/commons.module';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { LoyaltyLedgerModule } from '../loyalty/loyalty-ledger.module';
import { HashingService } from '../iam/hashing/hashing.service';
import { BcryptService } from '../iam/hashing/bcrypt.service';
import { StepUpStore } from '../iam/mfa/step-up.store';
import { AccountClosureRepository } from './account-closure.repository';
import { AccountClosureService } from './account-closure.service';
import { DataExportService } from './data-export.service';
import { DataProtectionResolver } from './data-protection.resolver';

/** Data subject rights (P10-K.5): closing an account and exporting one's data. */
@Module({
  imports: [CommonsModule, PrismaModule, NotificationsModule, LoyaltyLedgerModule],
  providers: [
    AccountClosureRepository,
    AccountClosureService,
    DataExportService,
    DataProtectionResolver,
    { provide: HashingService, useClass: BcryptService },
    StepUpStore,
  ],
})
export class DataProtectionModule {}
