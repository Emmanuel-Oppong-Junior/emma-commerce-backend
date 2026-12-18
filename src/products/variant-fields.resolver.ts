import { NotFoundException } from '@nestjs/common';
import { Args, Int, Parent, ResolveField, Resolver } from '@nestjs/graphql';
import { Variant } from '../variant/entities/variant.entity';
import { MoneyObject } from '../commons/money/money.object';
import { PublicPromotion } from '../promotions/entities/promotion.entity';
import { VariantPriceTier } from '../price-lists/entities/price-list.entity';
import { ActiveUser } from '../iam/authentication/decorators/active-user.decorator';
import { DisplayedQuantityOffer, ListPrice } from '../pricing/price';
import { PromotionType } from '../generated/prisma/client';
import { VariantOffer } from '../promotions/entities/variant-offer.entity';
import { PromotionLoader } from './loaders/promotion.loader';
import { ProductsLoader } from './loaders/products.loader';
import { Product } from './entities/product.entity';
import { badRequest } from '../commons/refusals';

const DEFAULT_OFFERS_SHOWN = 3;
const MAX_OFFERS_SHOWN = 10;

function toOffer({ promotion, rewardsThisVariant }: DisplayedQuantityOffer): VariantOffer {
  const bxgy = promotion.type === PromotionType.BXGY;
  const tierValue = (type: PromotionType, value: (typeof promotion.tiers)[number]['value']) =>
    promotion.tierValueType === type ? value : null;
  return {
    promotion: { id: promotion.id, name: promotion.name, description: promotion.description, endsAt: promotion.endsAt },
    type: promotion.type,
    buyQuantity: bxgy ? promotion.buyQuantity : null,
    getQuantity: bxgy ? promotion.getQuantity : null,
    rewardPercentOff: bxgy ? promotion.value : null,
    maxApplications: bxgy ? promotion.maxApplications : null,
    rewardsThisVariant,
    tiers: promotion.tiers
      .filter((tier) => tier.minimumQuantity !== null)
      .map((tier) => ({
        minQuantity: tier.minimumQuantity!,
        percentOff: tierValue(PromotionType.PERCENT, tier.value),
        amountOff: tierValue(PromotionType.AMOUNT_OFF, tier.value),
        unitPrice: tierValue(PromotionType.FIXED_PRICE, tier.value),
      }))
      .sort((a, b) => a.minQuantity - b.minQuantity),
  };
}

const toTier = (tier: ListPrice): VariantPriceTier => ({
  minQuantity: tier.minQuantity,
  unitPrice: tier.unitPrice,
  promotionsApply: tier.allowPromotions,
});

// Viewer-dependent price fields of a variant: they need the product module's loader, keyed by the signed-in user.
@Resolver(() => Variant)
export class VariantFieldsResolver {
  constructor(
    private readonly promotionLoader: PromotionLoader,
    private readonly productsLoader: ProductsLoader,
  ) {}

  // variants/variant select only id and name of the product (or none), so use the parent's product only when it is a
  // full row; otherwise load it. The loader is unfiltered: staff reads and the variants of a product, cart or order the
  // viewer can already see.
  @ResolveField(() => Product)
  async product(@Parent() variant: Variant): Promise<Product> {
    const loaded = variant.product as Partial<Product> | undefined;
    if (loaded && 'createdAt' in loaded) return loaded as Product;
    const product = await this.productsLoader.loader.load(variant.productId);
    if (!product) throw new NotFoundException(`Product "${variant.productId}" not found`);
    return product as unknown as Product;
  }

  @ResolveField(() => MoneyObject, {
    nullable: true,
    description:
      'Price of one unit after the best automatic promotion on it (its own, its product, category or brand); ' +
      'null without one. For a signed-in customer it starts from their price-list price when that applies to a single ' +
      'unit (none when the list does not allow promotions) and includes their customer-group and first-order ' +
      'promotions. Checkout may differ: coupons, cart minimums and cart promotions apply there.',
  })
  async discountedPrice(@Parent() variant: Variant, @ActiveUser('id') userId: string | undefined) {
    const { discountedPrice, discountAmount } = await this.promotionLoader.loader.load({
      userId: userId ?? null,
      variantId: variant.id,
    });
    return discountAmount.isZero() ? null : discountedPrice;
  }

  @ResolveField(() => PublicPromotion, { nullable: true, description: 'The promotion behind discountedPrice' })
  async appliedPromotion(
    @Parent() variant: Variant,
    @ActiveUser('id') userId: string | undefined,
  ): Promise<PublicPromotion | null> {
    const { promotion } = await this.promotionLoader.loader.load({ userId: userId ?? null, variantId: variant.id });
    return promotion
      ? { id: promotion.id, name: promotion.name, description: promotion.description, endsAt: promotion.endsAt }
      : null;
  }

  @ResolveField(() => [VariantOffer], {
    description:
      'Buy-X-get-Y and volume (tiered) offers on this variant, by priority: automatic ones only, as discountedPrice ' +
      "decides who sees them (a visitor: those open to everyone; a signed-in customer: also their groups' and " +
      'first-order ones; none when their price list does not allow promotions). Terms only: checkout prices them on ' +
      'the whole cart.',
  })
  async offers(
    @Parent() variant: Variant,
    @ActiveUser('id') userId: string | undefined,
    @Args('first', {
      type: () => Int,
      defaultValue: DEFAULT_OFFERS_SHOWN,
      description: `How many offers, highest priority first (1-${MAX_OFFERS_SHOWN}, default ${DEFAULT_OFFERS_SHOWN})`,
    })
    first: number,
  ): Promise<VariantOffer[]> {
    if (!Number.isInteger(first) || first < 1 || first > MAX_OFFERS_SHOWN) {
      throw badRequest('INVALID_PAGE_SIZE', `first must be an integer from 1 to ${MAX_OFFERS_SHOWN}, got ${first}`);
    }
    const { quantityOffers } = await this.promotionLoader.loader.load({
      userId: userId ?? null,
      variantId: variant.id,
    });
    return quantityOffers.slice(0, first).map(toOffer);
  }

  @ResolveField(() => VariantPriceTier, {
    nullable: true,
    description:
      "The signed-in customer's B2B price at its minimum quantity (the first of priceTiers); null for a visitor or " +
      'when none of their price lists prices this variant below its normal price',
  })
  async customerPrice(
    @Parent() variant: Variant,
    @ActiveUser('id') userId: string | undefined,
  ): Promise<VariantPriceTier | null> {
    if (!userId) return null;
    const { priceTiers } = await this.promotionLoader.loader.load({ userId, variantId: variant.id });
    return priceTiers?.length ? toTier(priceTiers[0]) : null;
  }

  @ResolveField(() => [VariantPriceTier], {
    nullable: true,
    description:
      "The signed-in customer's B2B unit prices by quantity, ascending (each from the quantity at which it applies, " +
      'counting units of this variant only); null for a visitor, empty when no price list applies',
  })
  async priceTiers(
    @Parent() variant: Variant,
    @ActiveUser('id') userId: string | undefined,
  ): Promise<VariantPriceTier[] | null> {
    if (!userId) return null;
    const { priceTiers } = await this.promotionLoader.loader.load({ userId, variantId: variant.id });
    return (priceTiers ?? []).map(toTier);
  }
}
