import { missingTin } from './store-settings-rules';

describe('missingTin (UAT-067)', () => {
  const registered = { vatRegistered: true, tin: 'GHA-123456789-0' };
  const unregistered = { vatRegistered: false, tin: null };

  it('refuses clearing the TIN of a VAT-registered store', () => {
    expect(missingTin(registered, { tin: null })).toBe(true);
  });

  it('refuses registering for VAT without a TIN, given or stored', () => {
    expect(missingTin(unregistered, { vatRegistered: true })).toBe(true);
    expect(missingTin(unregistered, { vatRegistered: true, tin: null })).toBe(true);
  });

  it('accepts registering with a TIN, keeping one, or clearing it once no longer registered', () => {
    expect(missingTin(unregistered, { vatRegistered: true, tin: 'C0001234567' })).toBe(false);
    expect(missingTin({ vatRegistered: false, tin: 'C0001234567' }, { vatRegistered: true })).toBe(false);
    expect(missingTin(registered, { vatRegistered: false, tin: null })).toBe(false);
    expect(missingTin(unregistered, { tin: null })).toBe(false);
  });

  it('leaves updates that touch neither field alone, even for a store already missing its TIN', () => {
    expect(missingTin({ vatRegistered: true, tin: null }, {})).toBe(false);
  });
});
