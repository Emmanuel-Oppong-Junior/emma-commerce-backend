import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { Prisma } from '../generated/prisma/client';
import { VariantService } from './variant.service';
import { CreateVariantInput } from './dto/create-variant.input';
import { AUDIT_TX, createAuditServiceMock, withoutUndefined } from '../../test/helpers/audit.helper';
import { PriceHistoryService } from '../price-history/price-history.service';
import { VariantHistory } from './variant-history';

const at = new Date('2026-11-20T00:00:00.000Z');
const apparelAxes = [
  {
    id: 'attribute_apparel_size',
    productTypeId: 'product_type_apparel',
    key: 'size',
    label: 'Size',
    dataType: 'TEXT' as const,
    unit: null,
    isRequired: false,
    allowedValues: [],
    isVariantAxis: true,
    isFilterable: true,
    position: 0,
    createdAt: at,
    updatedAt: at,
  },
  {
    id: 'attribute_apparel_colour',
    productTypeId: 'product_type_apparel',
    key: 'colour',
    label: 'Colour',
    dataType: 'TEXT' as const,
    unit: null,
    isRequired: false,
    allowedValues: [],
    isVariantAxis: true,
    isFilterable: true,
    position: 1,
    createdAt: at,
    updatedAt: at,
  },
];
const shirt = {
  id: 'prod-shirt',
  name: 'Shirt',
  isTaxable: false,
  productType: { key: 'apparel', attributes: apparelAxes },
};
const existingVariant = {
  id: 'var-m-red',
  productId: 'prod-shirt',
  sku: 'SHIRT-M-RED',
  barcode: null,
  optionValues: { size: 'M', colour: 'Red' },
  optionsKey: 'colour=red|size=m',
  price: new Decimal('100.00'),
  basePrice: new Decimal('100.00'),
  isActive: true,
  product: { id: 'prod-shirt', name: 'Shirt' },
};

/** Prices as the database returns them: Decimals, like the variant rows Prisma gives back. */
function storedPrices<T extends { price?: unknown; basePrice?: unknown }>(data: T): T {
  return {
    ...data,
    ...(data.price !== undefined && { price: new Decimal(data.price as string) }),
    ...(data.basePrice !== undefined && { basePrice: new Decimal(data.basePrice as string) }),
  };
}

function input(overrides: Partial<CreateVariantInput> = {}): CreateVariantInput {
  return {
    productId: 'prod-shirt',
    optionValues: { size: 'L', colour: 'red' },
    basePrice: new Decimal('120.00'),
    quantity: 7,
    ...overrides,
  };
}

const history = (counts: Partial<VariantHistory> = {}): VariantHistory => ({
  orderLines: 0,
  cartLines: 0,
  stockLevels: 0,
  stockReservations: 0,
  stockMovements: 0,
  transferLines: 0,
  stockTakeLines: 0,
  lots: 0,
  serialUnits: 0,
  purchaseOrderLines: 0,
  costChanges: 0,
  ...counts,
});

describe('VariantService', () => {
  let repository: Record<string, jest.Mock>;
  let audit: ReturnType<typeof createAuditServiceMock>;
  let tax: { getTotalActiveRate: jest.Mock };
  let stockLedger: { receiveOpening: jest.Mock };
  let priceHistory: { append: jest.Mock };
  let service: VariantService;

  beforeEach(() => {
    repository = {
      findProductForVariants: jest.fn().mockResolvedValue(shirt),
      findActiveWithOptions: jest.fn().mockResolvedValue(null),
      findBySkuOrBarcode: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(async (data) => storedPrices({ id: 'var-new', product: shirt, ...data })),
      findById: jest.fn().mockResolvedValue(existingVariant),
      findPage: jest.fn(),
      findByCode: jest.fn().mockResolvedValue(existingVariant),
      update: jest
        .fn()
        .mockImplementation(async (id, data) => storedPrices({ ...existingVariant, id, ...withoutUndefined(data) })),
      lockPrices: jest.fn().mockResolvedValue({ price: existingVariant.price, basePrice: existingVariant.basePrice }),
      countHistory: jest.fn().mockResolvedValue(history()),
      countVariants: jest.fn().mockResolvedValue(2),
      delete: jest.fn().mockResolvedValue(existingVariant),
    };
    audit = createAuditServiceMock();
    tax = { getTotalActiveRate: jest.fn().mockResolvedValue(new Prisma.Decimal('0.2')) };
    stockLedger = { receiveOpening: jest.fn() };
    priceHistory = { append: jest.fn().mockResolvedValue(undefined) };
    service = new VariantService(
      repository as never,
      audit as never,
      tax as never,
      stockLedger as never,
      new PriceHistoryService(priceHistory as never),
    );
  });

  describe('createVariant', () => {
    it('stores validated, normalised option values with their canonical key and the base price as price', async () => {
      await service.createVariant(input({ optionValues: { size: ' L ', colour: 'Red' } }), 'admin-1');

      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          productId: 'prod-shirt',
          optionValues: { size: 'L', colour: 'Red' },
          optionsKey: 'colour=red|size=l',
          basePrice: '120.00',
          price: '120.00',
        }),
        AUDIT_TX,
      );
      expect(tax.getTotalActiveRate).not.toHaveBeenCalled();
    });

    it('adds tax to the base price when the product is taxable (VAR-08)', async () => {
      repository.findProductForVariants.mockResolvedValue({ ...shirt, isTaxable: true });

      await service.createVariant(input({ basePrice: new Decimal('100.00') }), 'admin-1');

      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({ basePrice: '100.00', price: '120.00' }),
        AUDIT_TX,
      );
    });

    it('receives the opening stock as a RECEIPT in the same transaction (VAR-05)', async () => {
      await service.createVariant(input(), 'admin-1');

      expect(stockLedger.receiveOpening).toHaveBeenCalledWith(AUDIT_TX, 'var-new', 7, {
        actorId: 'admin-1',
        note: 'Initial stock',
      });
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ entity: 'Variant', entityId: 'var-new', action: 'CREATE' }),
        AUDIT_TX,
      );
    });

    it('records its first base price and selling price in the price history, in the same transaction', async () => {
      repository.findProductForVariants.mockResolvedValue({ ...shirt, isTaxable: true });

      await service.createVariant(input({ basePrice: new Decimal('50') }), 'admin-1');

      expect(priceHistory.append).toHaveBeenCalledTimes(1);
      expect(priceHistory.append).toHaveBeenCalledWith(
        AUDIT_TX,
        'var-new',
        [
          { field: 'BASE_PRICE', oldValue: null, newValue: new Decimal('50.00') },
          { field: 'PRICE', oldValue: null, newValue: new Decimal('60.00') },
        ],
        { source: 'VARIANT_CREATED', actorId: 'admin-1', reason: null },
      );
    });

    it('writes no stock movement for a variant created with no stock', async () => {
      await service.createVariant(input({ quantity: 0 }), 'admin-1');

      expect(stockLedger.receiveOpening).not.toHaveBeenCalled();
    });

    it("rejects option values the product type doesn't define", async () => {
      await expect(service.createVariant(input({ optionValues: { flavour: 'Mint' } }), 'admin-1')).rejects.toThrow(
        new BadRequestException(
          'Invalid option values for product type "apparel": flavour is not an attribute of this product type',
        ),
      );
      await expect(
        service.createVariant(input({ optionValues: { flavour: 'Mint' } }), 'admin-1'),
      ).rejects.toMatchObject({
        response: {
          extensions: {
            reason: 'INVALID_ATTRIBUTES',
            problems: [{ attribute: 'flavour', reason: 'UNKNOWN_ATTRIBUTE' }],
          },
        },
      });
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('refuses an option combination an active variant already has', async () => {
      repository.findActiveWithOptions.mockResolvedValue(existingVariant);

      await expect(
        service.createVariant(input({ optionValues: { size: 'm', colour: 'RED' } }), 'admin-1'),
      ).rejects.toThrow(ConflictException);
      expect(repository.findActiveWithOptions).toHaveBeenCalledWith('prod-shirt', 'colour=red|size=m');
    });

    it('refuses a SKU or barcode another variant uses', async () => {
      repository.findBySkuOrBarcode.mockResolvedValue({ id: 'var-other', sku: 'SHIRT-L', barcode: null });

      await expect(service.createVariant(input({ sku: 'shirt-l' }), 'admin-1')).rejects.toThrow(
        new ConflictException('SKU "shirt-l" is already used by variant "var-other"'),
      );
      await expect(service.createVariant(input({ sku: 'shirt-l' }), 'admin-1')).rejects.toMatchObject({
        response: { extensions: { reason: 'ALREADY_EXISTS', fields: ['sku'], variantId: 'var-other' } },
      });
    });

    it('rejects an unknown product with NOT_FOUND', async () => {
      repository.findProductForVariants.mockResolvedValue(null);
      await expect(service.createVariant(input(), 'admin-1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('prepare', () => {
    it('refuses two new variants with the same combination', async () => {
      await expect(
        service.prepare(shirt, [input({ optionValues: { size: 'S' } }), input({ optionValues: { size: 's' } })]),
      ).rejects.toMatchObject({
        message: 'Two variants have the same options (size=s)',
        response: { extensions: { reason: 'DUPLICATE_VARIANT_OPTIONS', optionsKey: 'size=s' } },
      });
    });

    it('refuses a SKU repeated within the batch', async () => {
      await expect(
        service.prepare(shirt, [input({ optionValues: {}, sku: 'A-1' }), input({ sku: 'a-1' })]),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('updateVariant', () => {
    it('re-validates new option values and checks the new combination is free', async () => {
      await service.updateVariant(
        'var-m-red',
        { id: 'var-m-red', optionValues: { size: 'XL', colour: 'Red' } },
        'admin-1',
      );

      expect(repository.findActiveWithOptions).toHaveBeenCalledWith('prod-shirt', 'colour=red|size=xl', 'var-m-red');
      expect(repository.update).toHaveBeenCalledWith(
        'var-m-red',
        expect.objectContaining({ optionValues: { size: 'XL', colour: 'Red' }, optionsKey: 'colour=red|size=xl' }),
        AUDIT_TX,
      );
    });

    it('recomputes the selling price from a new base price', async () => {
      repository.findProductForVariants.mockResolvedValue({ ...shirt, isTaxable: true });

      await service.updateVariant('var-m-red', { id: 'var-m-red', basePrice: new Decimal('50') }, 'admin-1');

      expect(repository.update).toHaveBeenCalledWith(
        'var-m-red',
        expect.objectContaining({ basePrice: '50.00', price: '60.00' }),
        AUDIT_TX,
      );
    });

    it('records each changed price field once, with the actor and reason, from the row-locked old prices', async () => {
      repository.findProductForVariants.mockResolvedValue({ ...shirt, isTaxable: true });

      await service.updateVariant(
        'var-m-red',
        { id: 'var-m-red', basePrice: new Decimal('50'), priceChangeReason: 'Supplier price drop' },
        'admin-1',
      );

      expect(repository.lockPrices).toHaveBeenCalledWith('var-m-red', AUDIT_TX);
      expect(priceHistory.append).toHaveBeenCalledTimes(1);
      expect(priceHistory.append).toHaveBeenCalledWith(
        AUDIT_TX,
        'var-m-red',
        [
          { field: 'BASE_PRICE', oldValue: new Decimal('100.00'), newValue: new Decimal('50.00') },
          { field: 'PRICE', oldValue: new Decimal('100.00'), newValue: new Decimal('60.00') },
        ],
        { source: 'ADMIN_EDIT', actorId: 'admin-1', reason: 'Supplier price drop' },
      );
    });

    it('records only the selling price when the base price stays and the tax moves it', async () => {
      repository.findProductForVariants.mockResolvedValue({ ...shirt, isTaxable: true });

      await service.updateVariant('var-m-red', { id: 'var-m-red', basePrice: new Decimal('100') }, 'admin-1');

      expect(priceHistory.append).toHaveBeenCalledWith(
        AUDIT_TX,
        'var-m-red',
        [{ field: 'PRICE', oldValue: new Decimal('100.00'), newValue: new Decimal('120.00') }],
        { source: 'ADMIN_EDIT', actorId: 'admin-1', reason: null },
      );
    });

    it('records no price change when the prices stay the same', async () => {
      await service.updateVariant('var-m-red', { id: 'var-m-red', basePrice: new Decimal('100.00') }, 'admin-1');

      expect(repository.update).toHaveBeenCalled();
      expect(priceHistory.append).not.toHaveBeenCalled();
    });

    it('neither locks nor records prices for an edit without a base price', async () => {
      await service.updateVariant('var-m-red', { id: 'var-m-red', sku: 'SHIRT-M-RED-2' }, 'admin-1');

      expect(repository.lockPrices).not.toHaveBeenCalled();
      expect(priceHistory.append).not.toHaveBeenCalled();
    });

    it('refuses to reactivate an archived variant whose combination is taken again', async () => {
      repository.findById.mockResolvedValue({ ...existingVariant, isActive: false });
      repository.findActiveWithOptions.mockResolvedValue({ id: 'var-new-m-red' });

      await expect(service.updateVariant('var-m-red', { id: 'var-m-red', isActive: true }, 'admin-1')).rejects.toThrow(
        ConflictException,
      );
    });

    it('archives without a combination check and audits the change', async () => {
      await service.updateVariant('var-m-red', { id: 'var-m-red', isActive: false }, 'admin-1');

      expect(repository.findActiveWithOptions).not.toHaveBeenCalled();
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'UPDATE', details: { changes: { isActive: { from: true, to: false } } } }),
        AUDIT_TX,
      );
    });
  });

  describe('deleteVariant', () => {
    it.each([
      [{ orderLines: 2 }, '2 order line(s)'],
      [{ cartLines: 1, stockMovements: 3 }, '1 cart line(s), 3 stock movement(s)'],
      [{ stockLevels: 1, lots: 2, serialUnits: 1 }, '1 stock level(s), 2 lot(s), 1 serial unit(s)'],
      [
        { transferLines: 1, stockTakeLines: 1, purchaseOrderLines: 1, costChanges: 2, stockReservations: 1 },
        '1 stock reservation(s), 1 stock transfer line(s), 1 stock-take line(s), 1 purchase order line(s), 2 cost change(s)',
      ],
    ])(
      'refuses with CONFLICT + VARIANT_HAS_HISTORY when history references it (VAR-07, UAT-049): %o',
      async (counts, references) => {
        repository.countHistory.mockResolvedValue(history(counts));

        const refused = service.deleteVariant('var-m-red', 'admin-1');

        await expect(refused).rejects.toThrow(
          `Variant "var-m-red" is referenced by ${references}; archive it (isActive: false) instead of deleting it`,
        );
        await expect(refused).rejects.toMatchObject({ response: { extensions: { reason: 'VARIANT_HAS_HISTORY' } } });
        expect(repository.countHistory).toHaveBeenCalledWith('var-m-red', AUDIT_TX);
        expect(repository.delete).not.toHaveBeenCalled();
      },
    );

    it("refuses to delete a product's only variant", async () => {
      repository.countVariants.mockResolvedValue(1);

      await expect(service.deleteVariant('var-m-red', 'admin-1')).rejects.toThrow(ConflictException);
    });

    it('deletes an unreferenced variant, audited', async () => {
      await service.deleteVariant('var-m-red', 'admin-1');

      expect(repository.delete).toHaveBeenCalledWith('var-m-red', AUDIT_TX);
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'DELETE' }), AUDIT_TX);
    });

    it('reports an unknown variant as NOT_FOUND', async () => {
      repository.findById.mockResolvedValue(null);

      await expect(service.deleteVariant('nope', 'admin-1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('getVariants', () => {
    it('pages by id, one extra row telling whether another page follows', async () => {
      repository.findPage.mockResolvedValue([[{ id: 'a' }, { id: 'b' }, { id: 'c' }], 5]);

      const page = await service.getVariants({ first: 2, after: 'x' }, 'prod-shirt');

      expect(repository.findPage).toHaveBeenCalledWith(
        { productId: 'prod-shirt' },
        { take: 3, skip: 1, cursor: { id: 'x' } },
      );
      expect(page).toEqual({ nodes: [{ id: 'a' }, { id: 'b' }], totalCount: 5, hasNextPage: true });
    });
  });

  describe('findByCode (P11-C.1, UAT-095)', () => {
    it('looks the trimmed code up', async () => {
      await expect(service.findByCode('  EE-ORAIMO-USBC-CABLE-1 ')).resolves.toBe(existingVariant);
      expect(repository.findByCode).toHaveBeenCalledWith('EE-ORAIMO-USBC-CABLE-1');
    });

    it.each(['', '   ', 'x'.repeat(101)])('refuses the code %p', async (code) => {
      await expect(service.findByCode(code)).rejects.toMatchObject({
        response: { extensions: { reason: 'INVALID_CODE' } },
      });
      expect(repository.findByCode).not.toHaveBeenCalled();
    });
  });
});
