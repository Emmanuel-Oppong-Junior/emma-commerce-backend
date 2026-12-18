import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Product, ProductRelationKind } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../commons/audit.service';
import { PUBLIC_PRODUCT_WHERE } from '../products.service';
import { relatedProductsProblem } from './related-products';
import { badRequest } from '../../commons/refusals';

type Db = Prisma.TransactionClient;

export interface RelatedKey {
  productId: string;
  kind: ProductRelationKind;
}

/** Staff-curated related products and accessories of a product (P10-C.5). */
@Injectable()
export class RelatedProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Replaces the product's list of `kind` with `relatedProductIds`, in that order, under the product row lock; audited
   * on the product with the list before and after. Any status may be linked; customers see only published ones.
   * @throws BadRequestException for repeats, the product itself or more than the limit; NotFoundException for an
   *   unknown product.
   */
  async set(
    productId: string,
    kind: ProductRelationKind,
    relatedProductIds: string[],
    actorId: string,
  ): Promise<Product[]> {
    const problem = relatedProductsProblem(productId, relatedProductIds);
    if (problem) throw badRequest('INVALID_RELATED_PRODUCTS', problem);
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Product" WHERE "id" = ${productId} FOR UPDATE`;
      if (locked.length === 0) throw new NotFoundException(`Product "${productId}" not found`);
      const known = new Set(
        (await tx.product.findMany({ where: { id: { in: relatedProductIds } }, select: { id: true } })).map(
          (product) => product.id,
        ),
      );
      const unknown = relatedProductIds.find((id) => !known.has(id));
      if (unknown) throw new NotFoundException(`Product "${unknown}" not found`);
      const before = (await this.listIn(tx, { productId, kind })).map((product) => product.id);
      await tx.productRelation.deleteMany({ where: { productId, kind } });
      if (relatedProductIds.length > 0) {
        await tx.productRelation.createMany({
          data: relatedProductIds.map((relatedProductId, position) => ({
            productId,
            kind,
            relatedProductId,
            position,
          })),
        });
      }
      await this.audit.log(
        {
          entity: 'Product',
          entityId: productId,
          action: 'UPDATE',
          userId: actorId,
          details: { relatedProducts: { kind, from: before, to: relatedProductIds } },
        },
        tx,
      );
      return this.listIn(tx, { productId, kind });
    });
  }

  /** The whole list in order, whatever the linked products' status (staff). */
  async list(key: RelatedKey): Promise<Product[]> {
    await this.assertProduct(key.productId);
    return this.listIn(this.prisma, key);
  }

  /** The published related products of several lists at once, each in order. */
  async publishedFor(keys: readonly RelatedKey[]): Promise<Map<string, Product[]>> {
    const rows = await this.prisma.productRelation.findMany({
      where: {
        productId: { in: [...new Set(keys.map((key) => key.productId))] },
        kind: { in: [...new Set(keys.map((key) => key.kind))] },
        relatedProduct: PUBLIC_PRODUCT_WHERE,
      },
      orderBy: [{ position: 'asc' }],
      include: { relatedProduct: true },
    });
    const lists = new Map<string, Product[]>();
    for (const row of rows) {
      const key = relatedKeyOf(row);
      lists.set(key, [...(lists.get(key) ?? []), row.relatedProduct]);
    }
    return lists;
  }

  private async listIn(db: Db, { productId, kind }: RelatedKey): Promise<Product[]> {
    const rows = await db.productRelation.findMany({
      where: { productId, kind },
      orderBy: { position: 'asc' },
      include: { relatedProduct: true },
    });
    return rows.map((row) => row.relatedProduct);
  }

  private async assertProduct(productId: string): Promise<void> {
    if (!(await this.prisma.product.findUnique({ where: { id: productId }, select: { id: true } }))) {
      throw new NotFoundException(`Product "${productId}" not found`);
    }
  }
}

export function relatedKeyOf(key: RelatedKey): string {
  return `${key.productId}:${key.kind}`;
}
