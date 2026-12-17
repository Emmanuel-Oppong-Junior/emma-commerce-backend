import { ArgsType, Field, ID, registerEnumType } from '@nestjs/graphql';
import { ArrayMaxSize, ArrayUnique, IsEnum, IsString } from 'class-validator';
import { ProductRelationKind } from '../../generated/prisma/client';
import { MAX_RELATED_PRODUCTS } from './related-products';

registerEnumType(ProductRelationKind, {
  name: 'ProductRelationKind',
  description: 'How a product page links another product',
  valuesMap: {
    RELATED: { description: '"You may also like": alternatives and similar products' },
    ACCESSORY: { description: 'Goes with it: a case and charger for a phone' },
  },
});

@ArgsType()
export class SetRelatedProductsArgs {
  @Field(() => ID)
  @IsString()
  productId: string;

  @Field(() => ProductRelationKind)
  @IsEnum(ProductRelationKind)
  kind: ProductRelationKind;

  @Field(() => [ID], {
    description: `The whole list in display order (at most ${MAX_RELATED_PRODUCTS}, no repeats); [] clears it`,
  })
  @ArrayMaxSize(MAX_RELATED_PRODUCTS)
  @ArrayUnique()
  @IsString({ each: true })
  relatedProductIds: string[];
}

@ArgsType()
export class AdminRelatedProductsArgs {
  @Field(() => ID)
  @IsString()
  productId: string;

  @Field(() => ProductRelationKind)
  @IsEnum(ProductRelationKind)
  kind: ProductRelationKind;
}
