import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { GhanaRegion } from '../addresses/enums/ghana-region.enum';
import { StoreService } from './store.service';
import { StoreRepository } from './store.repository';
import { AuditService } from '../commons/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma, Store } from '../generated/prisma/client';

const fixedDate = new Date('2026-11-18T00:00:00.000Z');
const store: Store = {
  id: 'store',
  singleton: true,
  legalName: 'My Store',
  tradingName: 'My Store',
  tin: null,
  vatRegistered: false,
  pricesIncludeTax: true,
  currency: 'GHS',
  supportEmail: null,
  supportPhone: null,
  addressStreet: null,
  addressArea: null,
  addressCity: null,
  addressRegion: null,
  addressGhanaPostGps: null,
  logoUrl: null,
  nextOrderNumber: 10001,
  nextInvoiceNumber: 1,
  nextCreditNoteNumber: 1,
  cardPaymentsEnabled: true,
  mobileMoneyPaymentsEnabled: true,
  cashOnDeliveryEnabled: true,
  cardPaymentProvider: 'PAYSTACK',
  mobileMoneyPaymentProvider: 'PAYSTACK',
  codMaxOpenOrdersPerPhone: 2,
  codMaxOrderTotal: new Prisma.Decimal(2000),
  returnWindowDays: 14,
  abandonedCartReminderDelayHours: 4,
  loyaltyEarnPointsPerCedi: 1,
  loyaltyRedeemPointsPerCedi: 100,
  loyaltyMinRedeemPoints: 500,
  loyaltyMaxRedeemPercent: 50,
  loyaltyPointsExpiryMonths: 12,
  referralReferrerPoints: 500,
  referralNewCustomerPoints: 500,
  createdAt: fixedDate,
  updatedAt: fixedDate,
};

describe('StoreService', () => {
  const tx = {
    store: { findFirst: jest.fn(), update: jest.fn() },
    auditLog: { create: jest.fn() },
    $queryRaw: jest.fn(),
  };
  const prisma = { ...tx, $transaction: jest.fn((work: (client: typeof tx) => unknown) => work(tx)) };
  let service: StoreService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [StoreService, StoreRepository, AuditService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = module.get(StoreService);
  });

  it('reads the one store row', async () => {
    tx.store.findFirst.mockResolvedValue(store);

    await expect(service.getSettings()).resolves.toBe(store);
    expect(tx.store.findFirst).toHaveBeenCalledWith({ where: { singleton: true } });
  });

  it('reports a missing store row as a deployment error, not as a missing record', async () => {
    tx.store.findFirst.mockResolvedValue(null);

    await expect(service.getSettings()).rejects.toThrow('No Store row exists; apply the database migrations');
    await expect(service.getCurrency()).rejects.toThrow('No Store row exists; apply the database migrations');
  });

  it('returns the store currency', async () => {
    tx.store.findFirst.mockResolvedValue({ currency: 'GHS' });

    await expect(service.getCurrency()).resolves.toBe('GHS');
  });

  it('updates the settings and audits the changed fields on the same transaction', async () => {
    const updated = { ...store, tradingName: 'Emma Mart', tin: 'P0012345678', updatedAt: new Date() };
    tx.store.findFirst.mockResolvedValue(store);
    tx.store.update.mockResolvedValue(updated);

    const result = await service.updateSettings({ tradingName: 'Emma Mart', tin: 'P0012345678' }, 'super1');

    expect(result).toBe(updated);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.store.update).toHaveBeenCalledWith({
      where: { singleton: true },
      data: { tradingName: 'Emma Mart', tin: 'P0012345678' },
    });
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: {
        entity: 'Store',
        entityId: 'store',
        action: 'UPDATE',
        userId: 'super1',
        details: {
          changes: {
            tradingName: { from: 'My Store', to: 'Emma Mart' },
            tin: { from: null, to: 'P0012345678' },
          },
        },
      },
    });
  });

  it('writes nothing to the audit log when the update fails', async () => {
    tx.store.findFirst.mockResolvedValue(store);
    tx.store.update.mockRejectedValue(new Error('db down'));

    await expect(service.updateSettings({ tradingName: 'Emma Mart' }, 'super1')).rejects.toThrow('db down');
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('refuses to leave a VAT-registered store without a TIN (UAT-067)', async () => {
    tx.store.findFirst.mockResolvedValue({ ...store, vatRegistered: true, tin: 'P0012345678' });

    const error = await service.updateSettings({ tin: null }, 'super1').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({ extensions: { reason: 'TIN_REQUIRED' } });
    await expect(service.updateSettings({ vatRegistered: true, tin: null }, 'super1')).rejects.toThrow(
      'A VAT-registered store must have a TIN',
    );
    expect(tx.store.update).not.toHaveBeenCalled();
  });

  it('stores the business address in its columns, clears it with null, and removes the logo (UAT-066)', async () => {
    tx.store.findFirst.mockResolvedValue(store);
    tx.store.update.mockResolvedValue(store);
    const address = {
      street: '12 Oxford St',
      city: 'Accra',
      region: GhanaRegion.GREATER_ACCRA,
      ghanaPostGps: 'GA-123-4567',
    };

    await service.updateSettings({ businessAddress: address, removeLogo: true }, 'super1');
    await service.updateSettings({ businessAddress: null, removeLogo: false }, 'super1');

    expect(tx.store.update.mock.calls.map(([args]) => args.data)).toEqual([
      {
        addressStreet: '12 Oxford St',
        addressArea: null,
        addressCity: 'Accra',
        addressRegion: 'GREATER_ACCRA',
        addressGhanaPostGps: 'GA-123-4567',
        logoUrl: null,
      },
      { addressStreet: null, addressArea: null, addressCity: null, addressRegion: null, addressGhanaPostGps: null },
    ]);
  });
});
