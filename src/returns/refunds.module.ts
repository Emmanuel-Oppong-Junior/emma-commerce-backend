import { LoyaltyLedgerModule } from '../loyalty/loyalty-ledger.module';
import { Module } from '@nestjs/common';
import { CommonsModule } from '../commons/commons.module';
import { PaymentProvidersModule } from '../payment/providers/payment-providers.module';
import { OutboxModule } from '../outbox/outbox.module';
import { DisputesModule } from '../payment/disputes/disputes.module';
import { RefundsService } from './refunds.service';
import { RefundsResolver } from './refunds.resolver';
import { RefundRepository } from './refund.repository';
import { OrderRefundsResolver } from './order-refunds.resolver';
import { CustomerReturnRefundResolver, PaymentRefundsResolver } from './customer-refunds.resolver';
import { OrderCompletionModule } from '../order/completion/order-completion.module';

/**
 * Refunds of order payments. Its own module so OrderModule (cancellation refunds) and ReturnsModule (return refunds,
 * which also needs OrderModule for exchanges) can both use it.
 */
@Module({
  imports: [
    CommonsModule,
    PaymentProvidersModule,
    OutboxModule,
    DisputesModule,
    LoyaltyLedgerModule,
    OrderCompletionModule,
  ],
  providers: [
    RefundsService,
    RefundsResolver,
    RefundRepository,
    OrderRefundsResolver,
    PaymentRefundsResolver,
    CustomerReturnRefundResolver,
  ],
  exports: [RefundsService, RefundRepository],
})
export class RefundsModule {}
