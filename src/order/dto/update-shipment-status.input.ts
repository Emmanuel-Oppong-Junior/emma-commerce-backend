import { Field, ID, InputType } from '@nestjs/graphql';
import { IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ShipmentStatusEnum } from '../enums/order.enum';

@InputType()
export class UpdateShipmentStatusInput {
  @Field(() => ID, { description: 'The shipment that moves' })
  @IsNotEmpty()
  shipmentId: string;

  @Field(() => ShipmentStatusEnum, { description: 'The next fulfilment step (cancel with cancelShipment)' })
  @IsEnum(ShipmentStatusEnum)
  status: ShipmentStatusEnum;

  @Field({
    nullable: true,
    description:
      'Shown in the history and audit log; required for FAILED_DELIVERY (BAD_REQUEST FAILED_DELIVERY_REASON_REQUIRED)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
