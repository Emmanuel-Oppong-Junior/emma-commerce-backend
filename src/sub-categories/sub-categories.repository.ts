import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, SubCategory } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateSubCategoryInput } from './dto/create-sub-category.input';
import { conflict, Refusal } from '../commons/refusals';
import { ProductSearchText } from '../products/search/product-search-text';
import { CatalogueSlugs } from '../seo/catalogue-slugs';
import { byName } from '../commons/name-order';

@Injectable()
export class SubCategoriesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: CreateSubCategoryInput): Promise<SubCategory> {
    try {
      const row: Prisma.SubCategoryCreateInput = {
        name: data.name,
        description: data.description,
        image: data.image,
        slug: data.slug,
        metaTitle: data.metaTitle,
        metaDescription: data.metaDescription,
        ogImageUrl: data.ogImageUrl,
        category: { connect: { id: data.categoryId } },
      };
      return await CatalogueSlugs.create(this.prisma, 'SUB_CATEGORY', row, (db, filled) =>
        db.subCategory.create({ data: filled }),
      );
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw conflict(Refusal.ALREADY_EXISTS, 'A subcategory with this name already exists in this category', {
          fields: ['name', 'categoryId'],
        });
      }
      throw e;
    }
  }

  async findAll(): Promise<(SubCategory & { category: unknown })[]> {
    const subCategories = await this.prisma.subCategory.findMany({ include: { category: true } });
    return subCategories.sort(byName);
  }

  async findById(id: string): Promise<SubCategory | null> {
    return this.prisma.subCategory.findUnique({ where: { id } });
  }

  async findFirst(where: Prisma.SubCategoryWhereInput): Promise<SubCategory | null> {
    return this.prisma.subCategory.findFirst({ where });
  }

  async update(id: string, data: Prisma.SubCategoryUpdateInput): Promise<SubCategory> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const subCategory = await CatalogueSlugs.update(tx, 'SUB_CATEGORY', id, data.slug, (db) =>
          db.subCategory.update({ where: { id }, data }),
        );
        if (data.name !== undefined) await ProductSearchText.refresh(tx, { subcategoryId: id });
        return subCategory;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new NotFoundException('SubCategory not found');
      }
      throw e;
    }
  }

  async delete(id: string): Promise<SubCategory> {
    try {
      return await this.prisma.subCategory.delete({ where: { id } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new NotFoundException('SubCategory not found');
      }
      throw e;
    }
  }

  async countProducts(subcategoryId: string): Promise<number> {
    return this.prisma.product.count({ where: { subcategoryId } });
  }
}
