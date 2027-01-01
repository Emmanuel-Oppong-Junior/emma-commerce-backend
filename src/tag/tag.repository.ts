import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Tag } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { conflict, Refusal } from '../commons/refusals';
import { ProductSearchText } from '../products/search/product-search-text';
import { byName } from '../commons/name-order';

@Injectable()
export class TagRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(name: string): Promise<Tag> {
    try {
      return await this.prisma.tag.create({ data: { name } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw conflict(Refusal.ALREADY_EXISTS, `Tag name "${name}" is already in use`, { fields: ['name'] });
      }
      throw e;
    }
  }

  async findById(id: string): Promise<Tag | null> {
    return this.prisma.tag.findUnique({ where: { id } });
  }

  async findByName(name: string): Promise<Tag | null> {
    return this.prisma.tag.findUnique({ where: { name } });
  }

  async findAll(): Promise<Tag[]> {
    const tags = await this.prisma.tag.findMany();
    return tags.sort(byName);
  }

  async update(id: string, name: string): Promise<Tag> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const tag = await tx.tag.update({ where: { id }, data: { name } });
        await ProductSearchText.refresh(tx, { tagId: id });
        return tag;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new NotFoundException(`Tag "${id}" not found`);
      }
      throw e;
    }
  }

  /** Its product links go with it (cascade), so the products are read first to refresh their search text. */
  async delete(id: string): Promise<Tag> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const tagged = await tx.product.findMany({ where: { tags: { some: { id } } }, select: { id: true } });
        const tag = await tx.tag.delete({ where: { id } });
        await ProductSearchText.refresh(tx, { productIds: tagged.map((product) => product.id) });
        return tag;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new NotFoundException(`Tag "${id}" not found`);
      }
      throw e;
    }
  }

  async connectProducts(tagId: string, productIds: string[]): Promise<Tag> {
    return this.prisma.$transaction(async (tx) => {
      const tag = await tx.tag.update({
        where: { id: tagId },
        data: { products: { connect: productIds.map((id) => ({ id })) } },
      });
      await ProductSearchText.refresh(tx, { productIds });
      return tag;
    });
  }

  async disconnectProducts(tagId: string, productIds: string[]): Promise<Tag> {
    return this.prisma.$transaction(async (tx) => {
      const tag = await tx.tag.update({
        where: { id: tagId },
        data: { products: { disconnect: productIds.map((id) => ({ id })) } },
      });
      await ProductSearchText.refresh(tx, { productIds });
      return tag;
    });
  }
}
