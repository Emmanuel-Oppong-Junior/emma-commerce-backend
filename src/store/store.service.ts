import { BadRequestException, Injectable } from '@nestjs/common';
import { Currency, Prisma, Store } from '../generated/prisma/client';
import { AuditService, fieldChanges } from '../commons/audit.service';
import { StoreRepository } from './store.repository';
import { UpdateStoreSettingsInput } from './dto/update-store-settings.input';
import { missingTin } from './store-settings-rules';

const AUDITED_STORE_FIELDS = [
  'addressStreet',
  'addressArea',
  'addressCity',
  'addressRegion',
  'addressGhanaPostGps',
  'logoUrl',
  'legalName',
  'tradingName',
  'tin',
  'vatRegistered',
  'pricesIncludeTax',
  'supportEmail',
  'supportPhone',
  'returnWindowDays',
  'abandonedCartReminderDelayHours',
] as const satisfies readonly (keyof Store)[];

@Injectable()
export class StoreService {
  constructor(
    private readonly storeRepository: StoreRepository,
    private readonly auditService: AuditService,
  ) {}

  async getSettings(): Promise<Store> {
    return this.storeRepository.find();
  }

  /** The currency every price, charge and refund of this store is in. */
  async getCurrency(db?: Prisma.TransactionClient): Promise<Currency> {
    return this.storeRepository.findCurrency(db);
  }

  async updateSettings(input: UpdateStoreSettingsInput, actorId: string): Promise<Store> {
    const { after } = await this.auditService.record(
      async (tx) => {
        const before = await this.storeRepository.lock(tx);
        if (missingTin(before, input)) {
          throw new BadRequestException({
            message: 'A VAT-registered store must have a TIN',
            extensions: { reason: 'TIN_REQUIRED' },
          });
        }
        return { before, after: await this.storeRepository.update(toStoreUpdate(input), tx) };
      },
      ({ before, after }) => ({
        entity: 'Store',
        entityId: after.id,
        action: 'UPDATE',
        userId: actorId,
        details: { changes: fieldChanges(before, after, AUDITED_STORE_FIELDS) },
      }),
    );
    return after;
  }

  /** Stores an uploaded logo (already checked and stored by the caller) as the store's logo. Audited. */
  async setLogo(logoUrl: string, actorId: string): Promise<Store> {
    const { after } = await this.auditService.record(
      async (tx) => {
        const before = await this.storeRepository.lock(tx);
        return { before, after: await this.storeRepository.update({ logoUrl }, tx) };
      },
      ({ before, after }) => ({
        entity: 'Store',
        entityId: after.id,
        action: 'UPDATE',
        userId: actorId,
        details: { changes: fieldChanges(before, after, ['logoUrl']) },
      }),
    );
    return after;
  }
}

function toStoreUpdate({
  businessAddress,
  removeLogo,
  ...settings
}: UpdateStoreSettingsInput): Prisma.StoreUpdateInput {
  return {
    ...settings,
    ...(businessAddress !== undefined && {
      addressStreet: businessAddress?.street ?? null,
      addressArea: businessAddress?.area ?? null,
      addressCity: businessAddress?.city ?? null,
      addressRegion: businessAddress?.region ?? null,
      addressGhanaPostGps: businessAddress?.ghanaPostGps ?? null,
    }),
    ...(removeLogo && { logoUrl: null }),
  };
}

/** The address columns as one object; null while the store has none. */
export function businessAddressOf(store: Store) {
  if (!store.addressStreet || !store.addressCity || !store.addressRegion) return null;
  return {
    street: store.addressStreet,
    area: store.addressArea,
    city: store.addressCity,
    region: store.addressRegion,
    ghanaPostGps: store.addressGhanaPostGps,
  };
}
