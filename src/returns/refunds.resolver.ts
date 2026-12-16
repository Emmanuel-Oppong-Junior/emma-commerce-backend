import { Args, ID, Mutation, Parent, Query, ResolveField, Resolver } from '@nestjs/graphql';
import { RefundStatus } from '../generated/prisma/client';
import { ActiveUser } from '../iam/authentication/decorators/active-user.decorator';
import { RefundEntity, RefundLineEntity } from './entities/refund.entity';
import { RefundStatusEnum } from './enums/refund-status.enum';
import { RefundsService } from './refunds.service';
import { RequirePermission, RequireStepUp } from '../iam/authorization/policy.decorators';
import { RefundOrderInput } from './dto/refund-order.input';
import { SettleRefundInput } from './dto/settle-refund.input';

@Resolver(() => RefundEntity)
export class RefundsResolver {
  constructor(private readonly refundsService: RefundsService) {}

  @RequirePermission('payment.view')
  @Query(() => [RefundEntity], { description: 'List refunds, optionally by status, newest first (admin only)' })
  refunds(@Args('status', { type: () => RefundStatusEnum, nullable: true }) status?: RefundStatus) {
    return this.refundsService.findAll(status);
  }

  @RequirePermission('order.refund')
  @RequireStepUp()
  @Mutation(() => RefundEntity, {
    description:
      'Send a PENDING refund (e.g. an auto-refund of a flagged payment) or resend a FAILED one (admin only). An online ' +
      'refund Paystack accepts comes back SENDING and becomes PROCESSED (or FAILED) when Paystack reports it',
  })
  processPendingRefund(@ActiveUser('id') adminUserId: string, @Args('refundId', { type: () => ID }) refundId: string) {
    return this.refundsService.processPendingRefund(refundId, adminUserId);
  }

  @RequirePermission('order.refund')
  @RequireStepUp()
  @Mutation(() => RefundEntity, {
    description:
      'Refund a paid order outside the returns flow: line units, the delivery fee and/or a free amount, with a ' +
      'reason. Money only (nothing is restocked). Online payments are sent to Paystack at once and come back SENDING ' +
      'until Paystack reports the refund processed (then PROCESSED: the payment, return and points follow and the ' +
      'customer is told) or failed (FAILED); cash-on-delivery payments are recorded as cash handed back ' +
      '(PROCESSED). CONFLICT when it would refund more than is left ' +
      '(units of a line, the delivery fee twice, or above what the payment captured). Admin only',
  })
  refundOrder(@ActiveUser('id') adminUserId: string, @Args('input') input: RefundOrderInput) {
    return this.refundsService.refundOrder(
      {
        orderId: input.orderId,
        idempotencyKey: input.idempotencyKey,
        lines: input.lines ?? [],
        shipping: input.shipping ?? false,
        amount: input.amount ?? null,
        reason: input.reason,
        note: input.note,
      },
      adminUserId,
    );
  }

  @RequirePermission('order.refund')
  @RequireStepUp()
  @Mutation(() => RefundEntity, {
    description:
      'Settle a SENDING refund by hand after checking the Paystack dashboard: PROCESSED (the money went back; the ' +
      'payment, return and loyalty points follow and the customer is told) or FAILED (nothing was refunded; it can be ' +
      'sent again with processPendingRefund). For a refund whose send lost its answer or that Paystack never ' +
      'reported. Audited with the reason. CONFLICT unless the refund is SENDING (admin only)',
  })
  settleRefund(@ActiveUser('id') adminUserId: string, @Args('input') input: SettleRefundInput) {
    return this.refundsService.settleManually(
      {
        refundId: input.refundId,
        outcome: input.outcome,
        providerRefundId: input.providerRefundId ?? null,
        reason: input.reason.trim(),
      },
      adminUserId,
    );
  }

  @ResolveField(() => [RefundLineEntity])
  lines(@Parent() refund: RefundEntity) {
    return refund.lines ?? this.refundsService.findLines(refund.id);
  }
}
