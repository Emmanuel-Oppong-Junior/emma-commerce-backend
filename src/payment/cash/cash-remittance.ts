import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { badRequest } from '../../commons/refusals';
import { Prisma } from '../../generated/prisma/client';
import { COLLECTED_AT_CLOCK_SKEW_MS, RIDER_NOT_STAFF } from './cash-collection';

export const DISCREPANCY_NOTE_REQUIRED = 'DISCREPANCY_NOTE_REQUIRED';
export const COLLECTION_ALREADY_REMITTED = 'COLLECTION_ALREADY_REMITTED';
export const SELF_REMITTANCE = 'SELF_REMITTANCE';
export const INVALID_REMITTANCE = 'INVALID_REMITTANCE';
export const COLLECTION_NOT_RIDERS = 'COLLECTION_NOT_RIDERS';
export const INVALID_REMITTANCE_TIME = 'INVALID_REMITTANCE_TIME';
export const PAYOUT_ALREADY_REMITTED = 'PAYOUT_ALREADY_REMITTED';
export const PAYOUT_NOT_RIDERS = 'PAYOUT_NOT_RIDERS';
export const PAYOUTS_EXCEED_COLLECTIONS = 'PAYOUTS_EXCEED_COLLECTIONS';
export const PAYER_NOT_STAFF = 'PAYER_NOT_STAFF';

export enum DiscrepancyKind {
  SHORT = 'SHORT',
  OVER = 'OVER',
}

export interface RemittanceTotals {
  /** What the covered collections add up to, less the cash refunds paid out of them (P11-P.2). */
  expectedAmount: Prisma.Decimal;
  /** amount - expectedAmount: negative when the rider handed in less, positive when more. */
  discrepancy: Prisma.Decimal;
  kind: DiscrepancyKind | null;
}

export function discrepancyKind(discrepancy: Prisma.Decimal): DiscrepancyKind | null {
  if (discrepancy.isZero()) return null;
  return discrepancy.isNegative() ? DiscrepancyKind.SHORT : DiscrepancyKind.OVER;
}

const sumOf = (rows: { amount: Prisma.Decimal }[]) =>
  rows.reduce((sum, { amount }) => sum.plus(amount), new Prisma.Decimal(0));

/**
 * Expected = the collections less the refund payouts covered. Payouts larger than the collections would expect
 * negative cash: the person is owed money, which a remittance cannot record (BAD_REQUEST PAYOUTS_EXCEED_COLLECTIONS).
 */
export function remittanceTotals(
  collections: { amount: Prisma.Decimal }[],
  amount: Prisma.Decimal,
  payouts: { amount: Prisma.Decimal }[] = [],
): RemittanceTotals {
  const collected = sumOf(collections);
  const paidOut = sumOf(payouts);
  if (paidOut.gt(collected)) {
    throw badRequest(
      PAYOUTS_EXCEED_COLLECTIONS,
      `The refunds paid out (${paidOut.toFixed(2)}) are more than the collections covered (${collected.toFixed(2)}); cover the collections the refunds were paid from`,
    );
  }
  const expectedAmount = collected.minus(paidOut);
  const discrepancy = amount.minus(expectedAmount);
  return { expectedAmount, discrepancy, kind: discrepancyKind(discrepancy) };
}

/** A short or over remittance must say why; returns the trimmed note (null when blank). */
export function remittanceNote(totals: RemittanceTotals, note: string | null | undefined): string | null {
  const trimmed = note?.trim() || null;
  if (totals.kind && !trimmed) {
    throw new BadRequestException({
      message: `The remittance is ${totals.kind.toLowerCase()} by ${totals.discrepancy.abs().toFixed(2)} (expected ${totals.expectedAmount.toFixed(2)}); add a note explaining the difference`,
      extensions: { reason: DISCREPANCY_NOTE_REQUIRED },
    });
  }
  return trimmed;
}

/**
 * The request names at least one collection, or is an adjusting entry: cash with no collections (e.g. the rest of a
 * short remittance handed in later), which is all discrepancy and so needs its note.
 */
export function assertRemittanceNotEmpty(
  collectionIds: string[],
  amount: Prisma.Decimal,
  payoutIds: string[] = [],
): void {
  if (collectionIds.length === 0 && payoutIds.length === 0 && amount.isZero()) {
    throw badRequest(INVALID_REMITTANCE, 'A remittance needs at least one collection, refund payout or an amount');
  }
  if (new Set(collectionIds).size !== collectionIds.length) {
    throw badRequest(INVALID_REMITTANCE, 'A collection is listed more than once');
  }
  if (new Set(payoutIds).size !== payoutIds.length) {
    throw badRequest(INVALID_REMITTANCE, 'A refund payout is listed more than once');
  }
}

/** Separation of duties: whoever collected the cash never also confirms handing it in, so a shortfall has a witness. */
export function assertSeparateReceiver(riderId: string, receivedById: string): void {
  if (riderId === receivedById) {
    throw new ForbiddenException({
      message:
        'You cannot receive your own cash: another staff member with cod.cash.manage must record this remittance',
      extensions: { reason: SELF_REMITTANCE },
    });
  }
}

export function assertReceivedAt(receivedAt: Date, now: Date): void {
  if (receivedAt.getTime() > now.getTime() + COLLECTED_AT_CLOCK_SKEW_MS) {
    throw badRequest(INVALID_REMITTANCE_TIME, `receivedAt ${receivedAt.toISOString()} is in the future`);
  }
}

export interface RemittableCollection {
  id: string;
  riderId: string | null;
  remittanceId: string | null;
}

/** Every requested collection exists, was collected by this rider and has not been remitted yet. */
export function assertCollectionsRemittable(
  collectionIds: string[],
  found: RemittableCollection[],
  riderId: string,
): void {
  const byId = new Map(found.map((collection) => [collection.id, collection]));
  const missing = collectionIds.filter((id) => !byId.has(id));
  if (missing.length > 0) throw new NotFoundException(`Cash collection(s) not found: ${missing.join(', ')}`);
  const otherRider = found.filter((collection) => collection.riderId !== riderId);
  if (otherRider.length > 0) {
    throw badRequest(
      COLLECTION_NOT_RIDERS,
      `Cash collection(s) ${otherRider.map(({ id }) => id).join(', ')} were not collected by rider "${riderId}"`,
    );
  }
  const remitted = found.filter((collection) => collection.remittanceId !== null);
  if (remitted.length > 0) {
    throw new ConflictException({
      message: `Cash collection(s) ${remitted.map(({ id }) => id).join(', ')} have already been remitted`,
      extensions: { reason: COLLECTION_ALREADY_REMITTED },
    });
  }
}

export interface RemittablePayout {
  id: string;
  paidOutById: string;
  remittanceId: string | null;
}

/** Every requested refund payout exists, was paid out by this person and has not been netted in a remittance yet. */
export function assertPayoutsRemittable(payoutIds: string[], found: RemittablePayout[], riderId: string): void {
  const byId = new Map(found.map((payout) => [payout.id, payout]));
  const missing = payoutIds.filter((id) => !byId.has(id));
  if (missing.length > 0) throw new NotFoundException(`Cash refund payout(s) not found: ${missing.join(', ')}`);
  const otherPayer = found.filter((payout) => payout.paidOutById !== riderId);
  if (otherPayer.length > 0) {
    throw badRequest(
      PAYOUT_NOT_RIDERS,
      `Cash refund payout(s) ${otherPayer.map(({ id }) => id).join(', ')} were not paid out by "${riderId}"`,
    );
  }
  const remitted = found.filter((payout) => payout.remittanceId !== null);
  if (remitted.length > 0) {
    throw new ConflictException({
      message: `Cash refund payout(s) ${remitted.map(({ id }) => id).join(', ')} have already been remitted`,
      extensions: { reason: PAYOUT_ALREADY_REMITTED },
    });
  }
}

/** Whoever hands cash back for a refund holds the store's cash: an active staff member, as for any collection. */
export function assertCashPayer(payer: { isActive: boolean; isStaff: boolean } | null, payerId: string): void {
  if (!payer || !payer.isStaff || !payer.isActive) {
    throw badRequest(PAYER_NOT_STAFF, `"${payerId}" must be an active staff member of the store to pay a refund out`);
  }
}

export interface RemittingRiderFacts {
  isActive: boolean;
  isStaff: boolean;
  hasCollections: boolean;
}

/**
 * Cash is handed in by an active staff member, or by anyone who collected cash before (a rider who has since left
 * still owes what they collected).
 */
export function assertRemittingRider(rider: RemittingRiderFacts | null, riderId: string): void {
  if (!rider || !((rider.isStaff && rider.isActive) || rider.hasCollections)) {
    throw new BadRequestException({
      message: `Rider "${riderId}" must be an active staff member of the store or have collected cash before`,
      extensions: { reason: RIDER_NOT_STAFF },
    });
  }
}
