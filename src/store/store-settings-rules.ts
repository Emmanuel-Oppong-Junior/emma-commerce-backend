interface TaxRegistration {
  vatRegistered: boolean;
  tin: string | null;
}

/**
 * Whether the update would leave a VAT-registered store without a TIN. Only an update touching either field is
 * judged, so a store saved without one before this rule can still change its other settings.
 */
export function missingTin(stored: TaxRegistration, update: { vatRegistered?: boolean; tin?: string | null }): boolean {
  if (update.vatRegistered === undefined && update.tin === undefined) return false;
  const vatRegistered = update.vatRegistered ?? stored.vatRegistered;
  const tin = update.tin === undefined ? stored.tin : update.tin;
  return vatRegistered && !tin;
}
