import { Injectable } from '@nestjs/common';
import { Prisma, Product } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionLocks } from '../prisma/dialects/transaction-locks';
import { PUBLIC_PRODUCT_WHERE } from '../products/products.service';

type Tx = Prisma.TransactionClient;

@Injectable()
export class RecentlyViewedRepository {
  constructor(private readonly prisma: PrismaService) {}

  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }

  async isPublicProduct(productId: string): Promise<boolean> {
    return (await this.prisma.product.count({ where: { id: productId, ...PUBLIC_PRODUCT_WHERE } })) > 0;
  }

  /** Serialises one customer's view recordings, so the prune never leaves more than the limit. */
  async lockUser(tx: Tx, userId: string): Promise<void> {
    await TransactionLocks.lock(tx, { hashtext: `recently-viewed:${userId}` });
  }

  async upsert(tx: Tx, userId: string, productId: string, viewedAt: Date): Promise<void> {
    await tx.recentlyViewedProduct.upsert({
      where: { userId_productId: { userId, productId } },
      create: { userId, productId, viewedAt },
      update: { viewedAt },
    });
  }

  /**
   * Deletes all but the customer's `keep` latest views; returns how many went. Read then delete under lockUser: MySQL
   * refuses a DELETE whose subquery reads the same table, and LIMIT in an IN subquery. Every recording prunes, so the
   * read returns at most `keep` + 1 views.
   */
  async prune(tx: Tx, userId: string, keep: number): Promise<number> {
    const views = await tx.recentlyViewedProduct.findMany({
      where: { userId },
      orderBy: [{ viewedAt: 'desc' }, { productId: 'desc' }],
      select: { productId: true },
    });
    const older = views.slice(keep).map((view) => view.productId);
    if (older.length === 0) return 0;
    const { count } = await tx.recentlyViewedProduct.deleteMany({ where: { userId, productId: { in: older } } });
    return count;
  }

  /** The customer's latest viewed products that are still public, latest first. */
  async findPublicProducts(userId: string, limit: number): Promise<Product[]> {
    const views = await this.prisma.recentlyViewedProduct.findMany({
      where: { userId, product: PUBLIC_PRODUCT_WHERE },
      orderBy: [{ viewedAt: 'desc' }, { productId: 'desc' }],
      take: limit,
      include: { product: true },
    });
    return views.map((view) => view.product);
  }
}
