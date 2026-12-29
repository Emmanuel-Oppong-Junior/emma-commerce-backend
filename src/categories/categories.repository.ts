import { Injectable, NotFoundException } from '@nestjs/common';
import { Category, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { conflict, Refusal } from '../commons/refusals';
import { ProductSearchText } from '../products/search/product-search-text';
import { CatalogueSlugs } from '../seo/catalogue-slugs';

@Injectable()
export class CategoriesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: Prisma.CategoryCreateInput): Promise<Category> {
    try {
      return await CatalogueSlugs.create(this.prisma, 'CATEGORY', data, (db, row) => db.category.create({ data: row }));
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw conflict(Refusal.ALREADY_EXISTS, 'A category with this name already exists', { fields: ['name'] });
      }
      throw e;
    }
  }

  async findAll(queryOption: Prisma.CategoryFindManyArgs): Promise<Category[]> {
    return this.prisma.category.findMany(queryOption);
  }

  async findById(id: string): Promise<Category | null> {
    return this.prisma.category.findUnique({ where: { id } });
  }

  async findFirst(where: Prisma.CategoryWhereInput): Promise<Category | null> {
    return this.prisma.category.findFirst({ where });
  }

  async update(id: string, data: Prisma.CategoryUpdateInput): Promise<Category> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const category = await CatalogueSlugs.update(tx, 'CATEGORY', id, data.slug, (db) =>
          db.category.update({ where: { id }, data }),
        );
        if (data.name !== undefined) await ProductSearchText.refresh(tx, { categoryId: id });
        return category;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new NotFoundException('Category not found');
      }
      throw e;
    }
  }

  async delete(id: string): Promise<Category> {
    try {
      return await this.prisma.category.delete({ where: { id } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new NotFoundException('Category not found');
      }
      throw e;
    }
  }

  async countProducts(categoryId: string): Promise<number> {
    return this.prisma.product.count({ where: { categoryId } });
  }
}
