import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RecentlyViewedRepository } from './recently-viewed.repository';

describe('RecentlyViewedRepository.prune', () => {
  const repository = new RecentlyViewedRepository({} as PrismaService);
  const views = (...productIds: string[]) => productIds.map((productId) => ({ productId }));
  let tx: { recentlyViewedProduct: { findMany: jest.Mock; deleteMany: jest.Mock } };

  beforeEach(() => {
    tx = { recentlyViewedProduct: { findMany: jest.fn(), deleteMany: jest.fn().mockResolvedValue({ count: 2 }) } };
  });

  it('deletes the views after the latest `keep`, latest first by time then product', async () => {
    tx.recentlyViewedProduct.findMany.mockResolvedValue(views('p5', 'p4', 'p3', 'p2', 'p1'));

    const pruned = await repository.prune(tx as unknown as Prisma.TransactionClient, 'user1', 3);

    expect(pruned).toBe(2);
    expect(tx.recentlyViewedProduct.findMany).toHaveBeenCalledWith({
      where: { userId: 'user1' },
      orderBy: [{ viewedAt: 'desc' }, { productId: 'desc' }],
      select: { productId: true },
    });
    expect(tx.recentlyViewedProduct.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user1', productId: { in: ['p2', 'p1'] } },
    });
  });

  it('deletes nothing while the customer has at most `keep` views', async () => {
    tx.recentlyViewedProduct.findMany.mockResolvedValue(views('p3', 'p2', 'p1'));

    expect(await repository.prune(tx as unknown as Prisma.TransactionClient, 'user1', 3)).toBe(0);
    expect(tx.recentlyViewedProduct.deleteMany).not.toHaveBeenCalled();
  });
});
