import { Injectable, NotFoundException } from '@nestjs/common';
import { Brand, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionLocks } from '../prisma/dialects/transaction-locks';
import { nameKey } from '../prisma/dialects/name-key';
import { CatalogueSlugs } from '../seo/catalogue-slugs';
import { conflict, Refusal } from '../commons/refusals';
import { ProductSearchText } from '../products/search/product-search-text';

/** The key that makes brand names unique ignoring case and spacing (UAT-129). */
export function brandNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

@Injectable()
export class BrandRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Creates the brand unless another one has its name ignoring case and spacing (checked under a lock). */
  async create(data: Prisma.BrandCreateInput): Promise<Brand> {
    return this.prisma.$transaction(async (tx) => {
      await this.assertNameFree(tx, data.name);
      try {
        return await CatalogueSlugs.create(tx, 'BRAND', data, (db, row) => db.brand.create({ data: row }));
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          throw conflict(Refusal.ALREADY_EXISTS, 'A brand with this name already exists', { fields: ['name'] });
        }
        throw e;
      }
    });
  }

  /**
   * Updates the brand; a new name is checked like on create. Keeping a name that matches only ignoring case or spacing
   * is allowed, so brands that clashed before names were compared that way can still be edited.
   */
  async update(id: string, data: Prisma.BrandUpdateInput): Promise<Brand> {
    return this.prisma.$transaction(async (tx) => {
      if (typeof data.name === 'string') {
        const current = await tx.brand.findUnique({ where: { id }, select: { name: true } });
        if (!current || brandNameKey(current.name) !== brandNameKey(data.name)) {
          await this.assertNameFree(tx, data.name, id);
        }
      }
      try {
        const brand = await CatalogueSlugs.update(tx, 'BRAND', id, data.slug, (db) =>
          db.brand.update({ where: { id }, data }),
        );
        if (data.name !== undefined) await ProductSearchText.refresh(tx, { brandId: id });
        return brand;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
          throw new NotFoundException(`Brand with ID ${id} not found`);
        }
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          throw conflict(Refusal.ALREADY_EXISTS, 'A brand with this name already exists', { fields: ['name'] });
        }
        throw e;
      }
    });
  }

  /** Serialises brand naming, so two requests cannot both take a free name. */
  private async assertNameFree(tx: Prisma.TransactionClient, name: string, exceptId?: string): Promise<void> {
    await TransactionLocks.lock(tx, { hashtext: 'brand-names' });
    const [taken] = await tx.$queryRaw<{ name: string }[]>`
      SELECT name FROM "Brand"
      WHERE ${nameKey(Prisma.raw('name'))} = ${brandNameKey(name)}
        AND id <> ${exceptId ?? ''}
      LIMIT 1`;
    if (taken) {
      throw conflict(Refusal.ALREADY_EXISTS, `A brand named "${taken.name}" already exists`, { fields: ['name'] });
    }
  }

  async findById(id: string): Promise<Brand | null> {
    return this.prisma.brand.findUnique({ where: { id } });
  }

  async findBySlug(slug: string): Promise<Brand | null> {
    return this.prisma.brand.findUnique({ where: { slug } });
  }

  async findMany(queryOptions: Prisma.BrandFindManyArgs = {}): Promise<Brand[]> {
    return this.prisma.brand.findMany(queryOptions);
  }

  async countProducts(brandId: string): Promise<number> {
    return this.prisma.product.count({ where: { brandId } });
  }

  async delete(id: string): Promise<Brand> {
    try {
      return await this.prisma.brand.delete({ where: { id } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new NotFoundException(`Brand with ID ${id} not found`);
      }
      throw e;
    }
  }
}
