import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateStoreSettingsInput } from './update-store-settings.input';

const invalidFields = async (body: Record<string, unknown>) =>
  (await validate(plainToInstance(UpdateStoreSettingsInput, body))).map((error) => error.property);

describe('UpdateStoreSettingsInput', () => {
  it('accepts an empty update', async () => {
    await expect(invalidFields({})).resolves.toEqual([]);
  });

  it('accepts a full, valid update', async () => {
    await expect(
      invalidFields({
        legalName: 'Emma Commerce Ltd',
        tradingName: 'Emma Mart',
        tin: 'GHA-123456789-0',
        vatRegistered: true,
        pricesIncludeTax: false,
        supportEmail: 'help@example.com',
        supportPhone: '+233244000000',
        abandonedCartReminderDelayHours: 6,
      }),
    ).resolves.toEqual([]);
  });

  it('lets the optional contact and TIN fields be cleared with null', async () => {
    await expect(invalidFields({ tin: null, supportEmail: null, supportPhone: null })).resolves.toEqual([]);
  });

  it.each(['legalName', 'tradingName', 'vatRegistered', 'pricesIncludeTax'])(
    'rejects null for %s, which cannot be cleared',
    async (field) => {
      await expect(invalidFields({ [field]: null })).resolves.toEqual([field]);
    },
  );

  it.each(['', '   '])('rejects a blank legal name (%j)', async (legalName) => {
    await expect(invalidFields({ legalName })).resolves.toEqual(['legalName']);
  });

  it.each(['P001 234', 'P0012345678901234567890', 'P001/2345', ''])('rejects the TIN %j', async (tin) => {
    await expect(invalidFields({ tin })).resolves.toEqual(['tin']);
  });

  it.each([0, 73, 2.5, null])(
    'rejects the abandoned-cart reminder delay %p',
    async (abandonedCartReminderDelayHours) => {
      await expect(invalidFields({ abandonedCartReminderDelayHours })).resolves.toEqual([
        'abandonedCartReminderDelayHours',
      ]);
    },
  );

  it.each(['0244123456', '233 24 412 3456', '+233244123456', '00233-244-123-456'])(
    'stores the support phone %s in any Ghana form as +233244123456 (UAT-125)',
    async (supportPhone) => {
      const input = plainToInstance(UpdateStoreSettingsInput, { supportPhone });

      await expect(validate(input)).resolves.toEqual([]);
      expect(input.supportPhone).toBe('+233244123456');
    },
  );

  it('keeps accepting a support phone abroad in international format', async () => {
    const input = plainToInstance(UpdateStoreSettingsInput, { supportPhone: ' +447911123456 ' });

    await expect(validate(input)).resolves.toEqual([]);
    expect(input.supportPhone).toBe('+447911123456');
  });

  it('rejects an invalid support email and phone', async () => {
    await expect(invalidFields({ supportEmail: 'not-an-email', supportPhone: '12' })).resolves.toEqual([
      'supportEmail',
      'supportPhone',
    ]);
  });

  it('accepts a business address (GhanaPost GPS normalised) and null to clear it (UAT-066)', async () => {
    const input = plainToInstance(UpdateStoreSettingsInput, {
      businessAddress: { street: '12 Oxford St', city: 'Accra', region: 'GREATER_ACCRA', ghanaPostGps: 'ga1234567' },
    });

    await expect(validate(input)).resolves.toEqual([]);
    expect(input.businessAddress?.ghanaPostGps).toBe('GA-123-4567');
    await expect(invalidFields({ businessAddress: null, removeLogo: true })).resolves.toEqual([]);
  });

  it('rejects an incomplete business address or a bad GhanaPost GPS', async () => {
    const address = { street: '12 Oxford St', city: 'Accra', region: 'GREATER_ACCRA' };
    for (const businessAddress of [
      { ...address, street: ' ' },
      { ...address, city: undefined },
      { ...address, region: 'LAGOS' },
      { ...address, ghanaPostGps: 'GA12' },
    ]) {
      await expect(invalidFields({ businessAddress })).resolves.toEqual(['businessAddress']);
    }
    await expect(invalidFields({ removeLogo: null })).resolves.toEqual(['removeLogo']);
  });
});
