import { ArgsType, Field, ID, Int } from '@nestjs/graphql';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export const MAX_LOW_STOCK_LINES = 250;

@ArgsType()
export class LowStockArgs {
  @Field(() => ID, { nullable: true, description: 'Only stock at this location' })
  @IsOptional()
  @IsString()
  locationId?: string;

  @Field(() => Int, { defaultValue: 100, description: `At most this many lines (1-${MAX_LOW_STOCK_LINES})` })
  @IsInt()
  @Min(1)
  @Max(MAX_LOW_STOCK_LINES)
  first: number = 100;
}
