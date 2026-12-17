import { CreateProductInput } from './create-product.input';
import { Field, InputType, OmitType, PartialType } from '@nestjs/graphql';
import { IsBoolean, IsOptional } from 'class-validator';
import { PriceChangeReasonField } from '../../price-history/dto/price-change-reason.field';

// Variants are managed with createVariant/updateVariant/deleteVariant, and their stock through restock/adjust; the
// status through setProductStatus (its machine). isTaxable is redeclared without the create default: an omitted flag
// must leave the product as it is.
@InputType()
export class UpdateProductInput extends PartialType(
  OmitType(CreateProductInput, ['variants', 'status', 'isTaxable'] as const),
) {
  @Field(() => Boolean, {
    nullable: true,
    description: 'Whether variant prices add tax to their basePrice; changing it reprices every variant',
  })
  @IsOptional()
  @IsBoolean()
  isTaxable?: boolean;

  @PriceChangeReasonField()
  priceChangeReason?: string;
}
