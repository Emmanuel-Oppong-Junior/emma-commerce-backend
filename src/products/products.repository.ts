import { Injectable, NotFoundException } from '@nestjs/common';
import { Brand, Category, Prisma, Product, ProductStatus, SubCategory, Tag } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PriceChangeOrigin } from '../price-history/price-change';
import { insertRepricedChanges } from '../price-history/price-history.repository';
import { countVariantHistory, VariantHistory } from '../variant/variant-history';
import { conflict, Refusal } from '../commons/refusals';
import { ProductSearchText } from './search/product-search-text';
import { CatalogueSlugs } from '../seo/catalogue-slugs';

export interface VariantOptions {
  id: string;
  optionValues: Prisma.InputJsonObject;
  optionsKey: string;
}

@Injectable()
export class ProductsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    data: Prisma.ProductUncheckedCreateInput,
    include?: Prisma.ProductInclude,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<Product> {
    try {
      return await CatalogueSlugs.create(db, 'PRODUCT', data, async (tx, row) => {
        const product = await tx.product.create({ data: row, include });
        await ProductSearchText.refresh(tx, { productIds: [product.id] });
        return product;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw conflict(Refusal.ALREADY_EXISTS, 'The product conflicts with an existing one', {
          fields: [e.meta?.target].flat().filter((field): field is string => typeof field === 'string'),
        });
      }
      throw e;
    }
  }

  async update(
    id: string,
    data: Prisma.ProductUpdateInput | Prisma.ProductUncheckedUpdateInput,
    include?: Prisma.ProductInclude,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<Product> {
    try {
      return await CatalogueSlugs.update(db, 'PRODUCT', id, data.slug, async (tx) => {
        const product = await tx.product.update({ where: { id }, data, include });
        await ProductSearchText.refresh(tx, { productIds: [id] });
        return product;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new NotFoundException('Product not found');
      }
      throw e;
    }
  }

  async delete(id: string, db: Prisma.TransactionClient = this.prisma): Promise<Product> {
    try {
      return await db.product.delete({ where: { id } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new NotFoundException('Product not found');
      }
      throw e;
    }
  }

  async findById(id: string, select?: Prisma.ProductSelect): Promise<Product | null> {
    const opts: Prisma.ProductFindUniqueArgs = { where: { id } };
    if (select && Object.keys(select).length) opts.select = { ...select, id: true, productTypeId: true };
    return this.prisma.product.findUnique(opts);
  }

  async findFirst(where: Prisma.ProductWhereInput, select?: Prisma.ProductSelect): Promise<Product | null> {
    const opts: Prisma.ProductFindFirstArgs = { where };
    if (select && Object.keys(select).length) opts.select = { ...select, id: true, productTypeId: true };
    return this.prisma.product.findFirst(opts);
  }

  async findMany(
    options: { take?: number; skip?: number; cursor?: { id: string } },
    where: Prisma.ProductWhereInput,
    orderBy: Prisma.ProductOrderByWithRelationInput,
    select?: Prisma.ProductSelect,
  ): Promise<Product[]> {
    const queryOptions: Prisma.ProductFindManyArgs = {
      ...options,
      where,
      orderBy,
    };
    if (select && Object.keys(select).length) queryOptions.select = { ...select, id: true, productTypeId: true };
    return this.prisma.product.findMany(queryOptions);
  }

  async count(where: Prisma.ProductWhereInput): Promise<number> {
    return this.prisma.product.count({ where });
  }

  /** The products with these ids, in no particular order. */
  /** Moves the product from `from` to `to`; null when its status is no longer `from`. */
  async moveStatus(
    tx: Prisma.TransactionClient,
    id: string,
    from: ProductStatus,
    to: ProductStatus,
    publishedAt: Date | null,
  ): Promise<Product | null> {
    const { count } = await tx.product.updateMany({ where: { id, status: from }, data: { status: to, publishedAt } });
    return count === 1 ? tx.product.findUniqueOrThrow({ where: { id } }) : null;
  }

  async findManyByIds(ids: string[], select?: Prisma.ProductSelect): Promise<Product[]> {
    if (ids.length === 0) return [];
    const queryOptions: Prisma.ProductFindManyArgs = { where: { id: { in: ids } } };
    if (select && Object.keys(select).length) queryOptions.select = { ...select, id: true, productTypeId: true };
    return this.prisma.product.findMany(queryOptions);
  }

  async updateTags(
    productId: string,
    operation: 'connect' | 'disconnect',
    tagId: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<Product> {
    const product = await db.product.update({
      where: { id: productId },
      data: { tags: { [operation]: { id: tagId } } },
      include: { tags: true },
    });
    await ProductSearchText.refresh(db, { productIds: [productId] });
    return product;
  }

  // Cross-entity validation queries

  async findCategoryById(id: string): Promise<Category | null> {
    return this.prisma.category.findUnique({ where: { id } });
  }

  async findSubCategoryById(id: string): Promise<SubCategory | null> {
    return this.prisma.subCategory.findUnique({ where: { id } });
  }

  async findBrandById(id: string): Promise<Brand | null> {
    return this.prisma.brand.findUnique({ where: { id } });
  }

  async findTagById(id: string): Promise<Tag | null> {
    return this.prisma.tag.findUnique({ where: { id } });
  }

  async findVariantOptions(productId: string): Promise<{ id: string; optionValues: Prisma.JsonValue }[]> {
    return this.prisma.variant.findMany({ where: { productId }, select: { id: true, optionValues: true } });
  }

  async updateVariantOptions(variant: VariantOptions, db: Prisma.TransactionClient = this.prisma): Promise<void> {
    await db.variant.update({
      where: { id: variant.id },
      data: { optionValues: variant.optionValues, optionsKey: variant.optionsKey },
    });
  }

  /**
   * Sets each variant's price to basePrice × (1 + totalRate), rounded like taxInclusivePrice (0 removes tax), and
   * records a PriceChange for each price that moved.
   */
  async repriceVariants(
    productId: string,
    totalRate: Prisma.Decimal,
    origin: PriceChangeOrigin,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    // FOR UPDATE makes the old price the committed one when another transaction changed it first.
    await db.$executeRaw`
      WITH target AS (
        SELECT "id", "price" AS "oldPrice", ROUND("basePrice" * ${totalRate.plus(1)}::numeric, 2) AS "newPrice"
        FROM "Variant"
        WHERE "productId" = ${productId} AND "basePrice" IS NOT NULL
        FOR UPDATE
      ), repriced AS (
        UPDATE "Variant" v SET "price" = t."newPrice", "updatedAt" = now()
        FROM target t
        WHERE v."id" = t."id" AND t."oldPrice" IS DISTINCT FROM t."newPrice"
        RETURNING v."id", t."oldPrice", t."newPrice"
      )
      ${insertRepricedChanges(origin)}
    `;
  }

  async countHistory(productId: string, db: Prisma.TransactionClient = this.prisma): Promise<VariantHistory> {
    return countVariantHistory(db, { productId });
  }
}
