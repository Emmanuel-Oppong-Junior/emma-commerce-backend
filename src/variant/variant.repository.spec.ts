import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { generateSku, VariantRepository } from './variant.repository';

function knownError(code: string, target?: string[]) {
  return new Prisma.PrismaClientKnownRequestError('failed', { code, clientVersion: 'test', meta: { target } });
}

describe('VariantRepository', () => {
  let prisma: { variant: Record<string, jest.Mock> };
  let repository: VariantRepository;

  beforeEach(() => {
    prisma = { variant: { create: jest.fn(), update: jest.fn(), delete: jest.fn() } };
    repository = new VariantRepository(prisma as never);
  });

  it('generates a SKU when none is given and keeps a given one', async () => {
    prisma.variant.create.mockResolvedValue({});

    await repository.create({ productId: 'p', price: '1.00' });
    await repository.create({ productId: 'p', price: '1.00', sku: 'MY-SKU' });

    expect(prisma.variant.create.mock.calls[0][0].data.sku).toMatch(/^SKU-[0-9A-F]{12}$/);
    expect(prisma.variant.create.mock.calls[1][0].data.sku).toBe('MY-SKU');
    expect(generateSku()).not.toBe(generateSku());
  });

  it.each([
    [['sku'], 'Another variant already uses this SKU', ['sku']],
    [['barcode'], 'Another variant already uses this barcode', ['barcode']],
    [['productId', 'optionsKey'], 'The product already has an active variant with these options', ['optionValues']],
  ])('turns a unique violation on %o into CONFLICT + ALREADY_EXISTS', async (target, message, fields) => {
    prisma.variant.create.mockRejectedValue(knownError('P2002', target));

    const refused = repository.create({ productId: 'p', price: '1.00' });
    await expect(refused).rejects.toThrow(new ConflictException(message));
    await expect(refused).rejects.toMatchObject({ response: { extensions: { reason: 'ALREADY_EXISTS', fields } } });
  });

  it('turns a missing row into NOT_FOUND on update and delete', async () => {
    prisma.variant.update.mockRejectedValue(knownError('P2025'));
    prisma.variant.delete.mockRejectedValue(knownError('P2025'));

    await expect(repository.update('v1', {})).rejects.toThrow(new NotFoundException('Variant "v1" not found'));
    await expect(repository.delete('v1')).rejects.toThrow(NotFoundException);
  });

  it('rethrows other errors', async () => {
    prisma.variant.delete.mockRejectedValue(new Error('boom'));

    await expect(repository.delete('v1')).rejects.toThrow('boom');
  });

  describe('lockPrices', () => {
    it('reads the prices FOR UPDATE on the transaction', async () => {
      const prices = { price: new Prisma.Decimal('12.00'), basePrice: new Prisma.Decimal('10.00') };
      const queryRaw = jest.fn().mockResolvedValue([prices]);

      const result = await repository.lockPrices('v1', { $queryRaw: queryRaw } as never);

      expect(result).toBe(prices);
      const [sql, variantId] = queryRaw.mock.calls[0] as [TemplateStringsArray, unknown];
      expect(sql.join('?').replace(/\s+/g, ' ')).toContain('FROM "Variant" WHERE "id" = ? FOR UPDATE');
      expect(variantId).toBe('v1');
    });

    it('reports an unknown variant as NOT_FOUND', async () => {
      const queryRaw = jest.fn().mockResolvedValue([]);

      await expect(repository.lockPrices('gone', { $queryRaw: queryRaw } as never)).rejects.toThrow(
        new NotFoundException('Variant "gone" not found'),
      );
    });
  });

  describe('findByCode', () => {
    it('matches the barcode, or the SKU ignoring case with its wildcards escaped; barcode first, then the exact SKU', async () => {
      const queryRaw = jest.fn().mockResolvedValue([]);
      const lookup = new VariantRepository({ $queryRaw: queryRaw } as never);

      expect(await lookup.findByCode('SEED-LAP-00_%')).toBeNull();

      const [strings, ...values] = queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
      const query = Prisma.sql(strings, ...values);
      expect(query.sql.replace(/\s+/g, ' ')).toContain('WHERE "barcode" = ? OR "sku" ILIKE ?');
      expect(query.sql.replace(/\s+/g, ' ')).toContain(
        'ORDER BY CASE WHEN "barcode" = ? THEN 0 ELSE 1 END, CASE WHEN "sku" = ? THEN 0 ELSE 1 END, "id" LIMIT 1',
      );
      expect(query.values).toEqual(['SEED-LAP-00_%', 'SEED-LAP-00\\_\\%', 'SEED-LAP-00_%', 'SEED-LAP-00_%']);
    });
  });
});
