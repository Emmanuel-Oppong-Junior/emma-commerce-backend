import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Prisma, Variant } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { caseInsensitive, likeIgnoringCase } from '../prisma/dialects/case-insensitive';
import { VariantPrices } from '../price-history/price-change';
import { countVariantHistory, VariantHistory } from './variant-history';
import { conflict, Refusal } from '../commons/refusals';
import { AttributeDefinitionRow, withAllowedValueList } from '../product-types/product-types.repository';

export type VariantWithProduct = Variant & { product: { id: string; name: string } };
export type ProductForVariants = {
  id: string;
  name: string;
  isTaxable: boolean;
  trackSerials: boolean;
  productType: { key: string; attributes: AttributeDefinitionRow[] };
};

/** Variant create data; the SKU is generated when omitted. */
export type NewVariant = Omit<Prisma.VariantUncheckedCreateInput, 'sku'> & { sku?: string };

const WITH_PRODUCT = { product: { select: { id: true, name: true } } } satisfies Prisma.VariantInclude;

/** A unique-looking SKU for a variant created without one, e.g. "SKU-3F9A0C12B7E4". */
export function generateSku(): string {
  return `SKU-${randomBytes(6).toString('hex').toUpperCase()}`;
}

function duplicateRefusal(e: Prisma.PrismaClientKnownRequestError): ConflictException {
  const target = String((e.meta?.target as string[] | string | undefined) ?? '');
  if (target.includes('sku')) {
    return conflict(Refusal.ALREADY_EXISTS, 'Another variant already uses this SKU', { fields: ['sku'] });
  }
  if (target.includes('barcode')) {
    return conflict(Refusal.ALREADY_EXISTS, 'Another variant already uses this barcode', { fields: ['barcode'] });
  }
  if (target.includes('optionsKey')) {
    return conflict(Refusal.ALREADY_EXISTS, 'The product already has an active variant with these options', {
      fields: ['optionValues'],
    });
  }
  return conflict(Refusal.ALREADY_EXISTS, 'The variant conflicts with an existing one');
}

function translate(e: unknown, variantId?: string): unknown {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    if (e.code === 'P2002') return duplicateRefusal(e);
    if (e.code === 'P2025' && variantId) return new NotFoundException(`Variant "${variantId}" not found`);
  }
  return e;
}

@Injectable()
export class VariantRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findProductForVariants(productId: string): Promise<ProductForVariants | null> {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: {
        id: true,
        name: true,
        isTaxable: true,
        trackSerials: true,
        productType: { select: { key: true, attributes: true } },
      },
    });
    return (
      product && {
        ...product,
        productType: { ...product.productType, attributes: product.productType.attributes.map(withAllowedValueList) },
      }
    );
  }

  async create(data: NewVariant, db: Prisma.TransactionClient = this.prisma): Promise<VariantWithProduct> {
    try {
      return await db.variant.create({ data: { ...data, sku: data.sku ?? generateSku() }, include: WITH_PRODUCT });
    } catch (e) {
      throw translate(e);
    }
  }

  async findById(variantId: string): Promise<VariantWithProduct | null> {
    return this.prisma.variant.findUnique({ where: { id: variantId }, include: WITH_PRODUCT });
  }

  async findPage(
    where: Prisma.VariantWhereInput,
    options: { take: number; skip: number; cursor?: { id: string } },
  ): Promise<[Variant[], number]> {
    return Promise.all([
      this.prisma.variant.findMany({ where, ...options, orderBy: { id: 'asc' } }),
      this.prisma.variant.count({ where }),
    ]);
  }

  /** Another active variant of the product with the same option combination, if any. */
  async findActiveWithOptions(productId: string, optionsKey: string, exceptId?: string): Promise<Variant | null> {
    return this.prisma.variant.findFirst({
      where: { productId, optionsKey, isActive: true, ...(exceptId && { id: { not: exceptId } }) },
    });
  }

  async findBySkuOrBarcode(sku: string | undefined, barcode: string | undefined, exceptId?: string) {
    const or: Prisma.VariantWhereInput[] = [];
    if (sku) or.push({ sku: caseInsensitive({ equals: sku }) });
    if (barcode) or.push({ barcode });
    if (!or.length) return null;
    return this.prisma.variant.findFirst({
      where: { OR: or, ...(exceptId && { id: { not: exceptId } }) },
      select: { id: true, sku: true, barcode: true },
    });
  }

  /**
   * The variant scanned or typed at the counter (P11-C.1): the barcode exactly, else the SKU exactly, else the SKU
   * ignoring case (a LIKE pattern with its wildcards escaped; on PostgreSQL ILIKE, trigram index); the oldest id breaks
   * a tie. On MySQL the SKU column ignores case, so at most one SKU matches.
   */
  async findByCode(code: string): Promise<VariantWithProduct | null> {
    const pattern = code.replace(/[\\%_]/g, (character) => `\\${character}`);
    const [row] = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Variant" WHERE "barcode" = ${code} OR ${likeIgnoringCase(Prisma.raw('"sku"'), pattern)}
      ORDER BY CASE WHEN "barcode" = ${code} THEN 0 ELSE 1 END, CASE WHEN "sku" = ${code} THEN 0 ELSE 1 END, "id"
      LIMIT 1
    `;
    return row ? this.findById(row.id) : null;
  }

  /** The variant's current prices, row-locked until the transaction ends so they stay current while it reprices. */
  async lockPrices(variantId: string, tx: Prisma.TransactionClient): Promise<VariantPrices> {
    const [row] = await tx.$queryRaw<VariantPrices[]>`
      SELECT "price", "basePrice" FROM "Variant" WHERE "id" = ${variantId} FOR UPDATE
    `;
    if (!row) throw new NotFoundException(`Variant "${variantId}" not found`);
    return row;
  }

  async update(
    variantId: string,
    data: Prisma.VariantUncheckedUpdateInput,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<VariantWithProduct> {
    try {
      return await db.variant.update({ where: { id: variantId }, data, include: WITH_PRODUCT });
    } catch (e) {
      throw translate(e, variantId);
    }
  }

  async countHistory(variantId: string, db: Prisma.TransactionClient = this.prisma): Promise<VariantHistory> {
    return countVariantHistory(db, { id: variantId });
  }

  async countVariants(productId: string): Promise<number> {
    return this.prisma.variant.count({ where: { productId } });
  }

  async delete(variantId: string, db: Prisma.TransactionClient = this.prisma): Promise<Variant> {
    try {
      return await db.variant.delete({ where: { id: variantId } });
    } catch (e) {
      throw translate(e, variantId);
    }
  }
}
