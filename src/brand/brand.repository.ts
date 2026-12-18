import { Injectable, NotFoundException } from '@nestjs/common';
import { Brand, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { conflict, Refusal } from '../commons/refusals';

@Injectable()
export class BrandRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: Prisma.BrandCreateInput): Promise<Brand> {
    try {
      return await this.prisma.brand.create({ data });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw conflict(Refusal.ALREADY_EXISTS, 'A brand with this name already exists', { fields: ['name'] });
      }
      throw e;
    }
  }

  async update(id: string, data: Prisma.BrandUpdateInput): Promise<Brand> {
    try {
      return await this.prisma.brand.update({ where: { id }, data });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new NotFoundException(`Brand with ID ${id} not found`);
      }
      throw e;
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
