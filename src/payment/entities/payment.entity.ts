import { Field, ID, ObjectType, registerEnumType } from '@nestjs/graphql';
import { PaymentChannel, PaymentProvider } from '../../generated/prisma/client';
import { PaymentStatus } from '../enums/payment-status.enum';
import { Order } from '../../order/entities/order.entity';
import { Decimal } from '@prisma/client/runtime/client';
import GraphQLJSON from 'graphql-type-json';
import { MoneyObject } from '../../commons/money/money.object';

registerEnumType(PaymentChannel, {
  name: 'PaymentChannel',
  description:
    'How the money moved: CARD or MOBILE_MONEY online, CASH on delivery or at the counter, MOBILE_MONEY at the counter',
});

@ObjectType()
export class Payment {
  @Field(() => ID)
  id: string;

  @Field(() => ID)
  orderId: string;

  @Field(() => Order)
  order: Order;

  @Field(() => MoneyObject)
  amount: Decimal;

  @Field(() => String)
  currency: string;

  @Field(() => PaymentProvider, {
    description: 'Who handled the payment: PAYSTACK online, CASH_ON_DELIVERY, or IN_STORE at the counter',
  })
  provider: PaymentProvider;

  @Field(() => PaymentChannel, {
    nullable: true,
    description: 'How the money moved; null only for an older payment whose method was recorded as unrecognised text',
  })
  paymentMethod: PaymentChannel | null;

  @Field(() => PaymentStatus)
  status: PaymentStatus;

  @Field(() => String, { nullable: true })
  transactionId?: string;

  @Field(() => GraphQLJSON, {
    nullable: true,
    description: 'Transaction audit data from the payment provider',
  })
  paymentDetails?: Record<string, unknown>;

  @Field(() => Date)
  createdAt: Date;

  @Field(() => Date)
  updatedAt: Date;
}
