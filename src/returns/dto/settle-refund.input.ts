import { Field, ID, InputType, registerEnumType } from '@nestjs/graphql';
import { IsEnum, IsOptional, IsString, Length, MaxLength } from 'class-validator';

export enum RefundSettlementOutcome {
  PROCESSED = 'PROCESSED',
  FAILED = 'FAILED',
}

registerEnumType(RefundSettlementOutcome, {
  name: 'RefundSettlementOutcome',
  valuesMap: {
    PROCESSED: { description: 'The provider shows the money went back to the customer' },
    FAILED: { description: 'The provider shows no refund (or a failed one): nothing was refunded' },
  },
});

@InputType()
export class SettleRefundInput {
  @Field(() => ID)
  @IsString()
  refundId: string;

  @Field(() => RefundSettlementOutcome)
  @IsEnum(RefundSettlementOutcome)
  outcome: RefundSettlementOutcome;

  @Field(() => String, {
    nullable: true,
    description: "The provider's refund id, when the refund has none recorded (its send lost the answer)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  providerRefundId?: string;

  @Field({ description: 'What staff checked (e.g. "Paystack dashboard shows refund 19642845 processed"); audited' })
  @IsString()
  @Length(3, 500)
  reason: string;
}
