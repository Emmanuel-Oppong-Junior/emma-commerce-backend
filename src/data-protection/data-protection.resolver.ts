import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Throttle } from '@nestjs/throttler';
import { GraphQLJSONObject } from 'graphql-type-json';
import { Auth } from '../iam/authentication/decorators/auth.decorator';
import { AuthType } from '../iam/authentication/enums/auth-type.enum';
import { ActiveUser } from '../iam/authentication/decorators/active-user.decorator';
import { ActiveSession } from '../iam/authentication/decorators/active-session.decorator';
import { CustomerOnly, RequirePermission, RequireStepUp } from '../iam/authorization/policy.decorators';
import { User } from '../users/entities/user.entity';
import { AccountClosureService } from './account-closure.service';
import { DataExportService } from './data-export.service';
import { CloseCustomerAccountInput, CloseMyAccountInput } from './data-protection.inputs';

export const DATA_EXPORT_LIMIT = { dataExport: { limit: 5, ttl: 3_600_000 } };
const CLOSE_ACCOUNT_LIMIT = { auth: { limit: 5, ttl: 60_000 } };

@Resolver()
export class DataProtectionResolver {
  constructor(
    private readonly closure: AccountClosureService,
    private readonly dataExport: DataExportService,
  ) {}

  @Auth(AuthType.Bearer)
  @Throttle(DATA_EXPORT_LIMIT)
  @Query(() => GraphQLJSONObject, {
    description:
      'Everything the store holds about you, as one JSON document (Data Protection Act 2012, right of access): profile, ' +
      'addresses, orders with lines and payments/refunds, returns, reviews, questions, loyalty ledger, referrals, ' +
      'notification preferences and consent history, cart, saved items, wishlist, recently viewed. At most 5 per hour.',
  })
  myDataExport(@ActiveUser('id') userId: string) {
    return this.dataExport.exportFor(userId, new Date());
  }

  @CustomerOnly()
  @Throttle(CLOSE_ACCOUNT_LIMIT)
  @Mutation(() => Boolean, {
    description:
      'Close your account for good (Data Protection Act 2012, erasure): your name, email, phone, addresses, sign-in ' +
      'methods, cart, wishlist and marketing consent are removed, points forfeited and every session ended; orders, ' +
      'payments and refunds stay for tax records, reviews and questions stay shown as "Customer". Needs your password ' +
      '(BAD_REQUEST WRONG_PASSWORD; PASSWORD_REQUIRED for an empty one or a social-only account, which sets one with ' +
      'forgotPassword first) and, with two-factor authentication, a step-up ' +
      '(FORBIDDEN STEP_UP_REQUIRED). CONFLICT OPEN_ORDERS, OPEN_RETURNS or OPEN_REFUNDS while something is unfinished.',
  })
  async closeMyAccount(
    @ActiveUser('id') userId: string,
    @ActiveSession() sessionId: string | undefined,
    @Args('input') input: CloseMyAccountInput,
  ): Promise<boolean> {
    await this.closure.closeOwnAccount(userId, sessionId, input.password);
    return true;
  }

  @RequirePermission('user.manage')
  @RequireStepUp()
  @Mutation(() => User, {
    description:
      "Close a customer's account on their request, with the same effects and refusals as closeMyAccount (user.manage " +
      '+ step-up; audited with the reason). FORBIDDEN STAFF_ACCOUNT for a staff account.',
  })
  closeCustomerAccount(@ActiveUser('id') actorId: string, @Args('input') input: CloseCustomerAccountInput) {
    return this.closure.closeCustomerAccount(input.userId, input.reason.trim(), actorId);
  }
}
