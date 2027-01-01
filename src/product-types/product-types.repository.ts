import { Injectable } from '@nestjs/common';
import { AttributeDefinition, Prisma, ProductType } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { conflict, Refusal } from '../commons/refusals';
import { stringList } from '../prisma/dialects/list-columns';
import { byName } from '../commons/name-order';

type WithAllowedValueList<A> = Omit<A, 'allowedValues'> & { allowedValues: string[] };

/** An attribute definition with its allowed values read as a list (a JSON array on MySQL). */
export type AttributeDefinitionRow = WithAllowedValueList<AttributeDefinition>;

export type ProductTypeWithAttributes = ProductType & { attributes: AttributeDefinitionRow[] };

export function withAllowedValueList<A extends { allowedValues: readonly string[] | Prisma.JsonValue }>(
  attribute: A,
): WithAllowedValueList<A> {
  return { ...attribute, allowedValues: stringList(attribute.allowedValues, 'AttributeDefinition.allowedValues') };
}

function withAttributeLists(type: ProductType & { attributes: AttributeDefinition[] }): ProductTypeWithAttributes {
  return { ...type, attributes: type.attributes.map(withAllowedValueList) };
}

const WITH_ATTRIBUTES = {
  attributes: { orderBy: [{ position: 'asc' }, { key: 'asc' }] },
} satisfies Prisma.ProductTypeInclude;

function conflictOnDuplicate(e: unknown, message: string): unknown {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
    return conflict(Refusal.ALREADY_EXISTS, message, { fields: ['key'] });
  }
  return e;
}

@Injectable()
export class ProductTypesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(): Promise<ProductTypeWithAttributes[]> {
    const types = await this.prisma.productType.findMany({ include: WITH_ATTRIBUTES });
    return types.sort(byName).map(withAttributeLists);
  }

  async findById(id: string, db: Prisma.TransactionClient = this.prisma): Promise<ProductTypeWithAttributes | null> {
    const type = await db.productType.findUnique({ where: { id }, include: WITH_ATTRIBUTES });
    return type && withAttributeLists(type);
  }

  async findManyByIds(ids: string[]): Promise<ProductTypeWithAttributes[]> {
    const types = await this.prisma.productType.findMany({ where: { id: { in: ids } }, include: WITH_ATTRIBUTES });
    return types.map(withAttributeLists);
  }

  async findAttributeById(id: string): Promise<AttributeDefinitionRow | null> {
    const attribute = await this.prisma.attributeDefinition.findUnique({ where: { id } });
    return attribute && withAllowedValueList(attribute);
  }

  async countProducts(productTypeId: string): Promise<number> {
    return this.prisma.product.count({ where: { productTypeId } });
  }

  async create(
    data: Prisma.ProductTypeCreateInput,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<ProductTypeWithAttributes> {
    try {
      return withAttributeLists(await db.productType.create({ data, include: WITH_ATTRIBUTES }));
    } catch (e) {
      throw conflictOnDuplicate(e, `A product type with key "${data.key}" already exists`);
    }
  }

  async update(
    id: string,
    data: Prisma.ProductTypeUpdateInput,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<ProductTypeWithAttributes> {
    return withAttributeLists(await db.productType.update({ where: { id }, data, include: WITH_ATTRIBUTES }));
  }

  async delete(id: string, db: Prisma.TransactionClient = this.prisma): Promise<ProductTypeWithAttributes> {
    return withAttributeLists(await db.productType.delete({ where: { id }, include: WITH_ATTRIBUTES }));
  }

  async createAttribute(
    data: Prisma.AttributeDefinitionUncheckedCreateInput,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<AttributeDefinitionRow> {
    try {
      return withAllowedValueList(await db.attributeDefinition.create({ data }));
    } catch (e) {
      throw conflictOnDuplicate(e, `The product type already has an attribute "${data.key}"`);
    }
  }

  async updateAttribute(
    id: string,
    data: Prisma.AttributeDefinitionUpdateInput,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<AttributeDefinitionRow> {
    return withAllowedValueList(await db.attributeDefinition.update({ where: { id }, data }));
  }

  async deleteAttribute(id: string, db: Prisma.TransactionClient = this.prisma): Promise<AttributeDefinitionRow> {
    return withAllowedValueList(await db.attributeDefinition.delete({ where: { id } }));
  }
}
