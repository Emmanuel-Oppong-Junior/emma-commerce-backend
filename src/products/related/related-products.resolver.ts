import { Injectable, Scope } from '@nestjs/common';
import { Args, Int, Mutation, Parent, Query, ResolveField, Resolver } from '@nestjs/graphql';
import * as DataLoader from 'dataloader';
import { ProductRelationKind } from '../../generated/prisma/client';
import { RequirePermission } from '../../iam/authorization/policy.decorators';
import { ActiveUser } from '../../iam/authentication/decorators/active-user.decorator';
import { Product } from '../entities/product.entity';
import { DEFAULT_RELATED_SHOWN, MAX_RELATED_PRODUCTS } from './related-products';
import { AdminRelatedProductsArgs, SetRelatedProductsArgs } from './related-products.args';
import { RelatedKey, relatedKeyOf, RelatedProductsService } from './related-products.service';
import { badRequest } from '../../commons/refusals';

@Injectable({ scope: Scope.REQUEST })
export class RelatedProductsLoader {
  constructor(private readonly related: RelatedProductsService) {}

  /** The published related products of every product on a page: one query per request. */
  readonly published = new DataLoader<RelatedKey, Product[], string>(
    async (keys: readonly RelatedKey[]) => {
      const lists = await this.related.publishedFor(keys);
      return keys.map((key) => (lists.get(relatedKeyOf(key)) ?? []) as unknown as Product[]);
    },
    { cacheKeyFn: relatedKeyOf },
  );
}

@Resolver(() => Product)
export class RelatedProductsResolver {
  constructor(
    private readonly related: RelatedProductsService,
    private readonly loader: RelatedProductsLoader,
  ) {}

  @ResolveField(() => [Product], {
    description:
      'Products staff linked to this one ("You may also like" or accessories), in their order; PUBLISHED ones only',
  })
  async relatedProducts(
    @Parent() product: Product,
    @Args('kind', { type: () => ProductRelationKind, defaultValue: ProductRelationKind.RELATED })
    kind: ProductRelationKind,
    @Args('first', {
      type: () => Int,
      defaultValue: DEFAULT_RELATED_SHOWN,
      description: `At most this many (1-${MAX_RELATED_PRODUCTS})`,
    })
    first: number,
  ): Promise<Product[]> {
    if (!Number.isInteger(first) || first < 1 || first > MAX_RELATED_PRODUCTS) {
      throw badRequest('INVALID_PAGE_SIZE', `first must be an integer from 1 to ${MAX_RELATED_PRODUCTS}, got ${first}`);
    }
    return (await this.loader.published.load({ productId: product.id, kind })).slice(0, first);
  }

  @RequirePermission('catalog.product.read')
  @Query(() => [Product], {
    description: "A product's related products of one kind in order, whatever their status (staff)",
  })
  async adminRelatedProducts(@Args() { productId, kind }: AdminRelatedProductsArgs): Promise<Product[]> {
    return (await this.related.list({ productId, kind })) as unknown as Product[];
  }

  @RequirePermission('catalog.product.write')
  @Mutation(() => [Product], {
    description:
      "Replaces a product's related products of one kind with the list given, in that order; returns the new list. " +
      'Audited on the product',
  })
  async setRelatedProducts(
    @Args() { productId, kind, relatedProductIds }: SetRelatedProductsArgs,
    @ActiveUser('id') actorId: string,
  ): Promise<Product[]> {
    return (await this.related.set(productId, kind, relatedProductIds, actorId)) as unknown as Product[];
  }
}
