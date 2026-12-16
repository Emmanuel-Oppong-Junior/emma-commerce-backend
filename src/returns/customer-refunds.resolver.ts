import { Parent, ResolveField, Resolver } from '@nestjs/graphql';
import { Decimal } from '@prisma/client/runtime/client';
import { RefundStatus } from '../generated/prisma/client';
import { MoneyObject } from '../commons/money/money.object';
import { Payment } from '../payment/entities/payment.entity';
import { CustomerReturn } from './entities/return.entities';
import { OrderRefund } from './entities/order-refund.entity';
import { toOrderRefund } from './order-refunds.resolver';
import { RefundsService } from './refunds.service';

// The parent queries already limit customers to their own payments and returns; OrderRefund leaves out staff details.
@Resolver(() => Payment)
export class PaymentRefundsResolver {
  constructor(private readonly refundsService: RefundsService) {}

  @ResolveField(() => [OrderRefund], { description: 'Refunds of this payment, oldest first' })
  async refunds(@Parent() payment: Payment): Promise<OrderRefund[]> {
    return (await this.refundsService.findForAttempt(payment.id)).map(toOrderRefund);
  }

  @ResolveField(() => MoneyObject, {
    description: 'What the refunds of this payment have sent back so far (PROCESSED ones); 0.00 when none',
  })
  async refundedAmount(@Parent() payment: Payment): Promise<Decimal> {
    const refunds = await this.refundsService.findForAttempt(payment.id);
    return refunds
      .filter((refund) => refund.status === RefundStatus.PROCESSED)
      .reduce((total, refund) => total.add(refund.amount), new Decimal(0));
  }
}

@Resolver(() => CustomerReturn)
export class CustomerReturnRefundResolver {
  constructor(private readonly refundsService: RefundsService) {}

  @ResolveField(() => OrderRefund, { nullable: true, description: 'The refund of this return, once recorded' })
  async refund(@Parent() request: CustomerReturn): Promise<OrderRefund | null> {
    const refund = await this.refundsService.findForReturn(request.id);
    return refund && toOrderRefund(refund);
  }
}
