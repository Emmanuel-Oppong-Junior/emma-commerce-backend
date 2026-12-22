import { ArgsType, Field, GraphQLISODateTime, ID, Int } from '@nestjs/graphql';
import { IsDate, IsEnum, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { FulfillmentType, OrderStatus, PaymentMethod, ShipmentStatus } from '../../generated/prisma/client';
import { Type } from 'class-transformer';
import { FulfillmentTypeEnum, OrderPaymentMethodEnum, OrderStatusEnum, ShipmentStatusEnum } from '../enums/order.enum';
import { MIN_NAME_SEARCH_LENGTH } from '../order-search';

export const MAX_ORDERS_PAGE = 100;

@ArgsType()
export class OrderPageArgs {
  @Field(() => Int, { defaultValue: 20, description: `1-${MAX_ORDERS_PAGE}` })
  @IsInt()
  @Min(1)
  @Max(MAX_ORDERS_PAGE)
  first: number = 20;

  @Field(() => ID, { nullable: true, description: 'Id of the last order of the previous page' })
  @IsOptional()
  @IsString()
  after?: string;
}

@ArgsType()
export class OrdersArgs extends OrderPageArgs {
  @Field(() => OrderStatusEnum, { nullable: true })
  @IsOptional()
  @IsEnum(OrderStatusEnum)
  status?: OrderStatus;

  @Field(() => Int, { nullable: true, description: 'The order number, e.g. 10170' })
  @IsOptional()
  @IsInt()
  @Min(1)
  orderNumber?: number;

  @Field({
    nullable: true,
    description:
      "Any phone of the order (contact, guest, cash on delivery) or of the customer's account; a Ghana number " +
      'matches in any format (0XXXXXXXXX, +233XXXXXXXXX, ...)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;

  @Field({ nullable: true, description: "The order's contact email or the customer's account email, ignoring case" })
  @IsOptional()
  @IsString()
  @MaxLength(254)
  email?: string;

  @Field({
    nullable: true,
    description:
      `Part of the order's contact name or the customer's account name, ignoring case; at least ` +
      `${MIN_NAME_SEARCH_LENGTH} characters`,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @Field(() => GraphQLISODateTime, { nullable: true, description: 'Placed at or after' })
  @IsOptional()
  @IsDate()
  @Type(() => Date)
  placedFrom?: Date;

  @Field(() => GraphQLISODateTime, { nullable: true, description: 'Placed before' })
  @IsOptional()
  @IsDate()
  @Type(() => Date)
  placedTo?: Date;

  @Field(() => FulfillmentTypeEnum, { nullable: true })
  @IsOptional()
  @IsEnum(FulfillmentTypeEnum)
  fulfillmentType?: FulfillmentType;

  @Field(() => OrderPaymentMethodEnum, { nullable: true })
  @IsOptional()
  @IsEnum(OrderPaymentMethodEnum)
  paymentMethod?: PaymentMethod;

  @Field(() => ShipmentStatusEnum, {
    nullable: true,
    description: 'Orders with at least one shipment in this status, e.g. FAILED_DELIVERY: the customers to call back',
  })
  @IsOptional()
  @IsEnum(ShipmentStatusEnum)
  shipmentStatus?: ShipmentStatus;
}
