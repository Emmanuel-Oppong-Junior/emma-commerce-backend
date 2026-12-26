import { Injectable } from '@nestjs/common';
import { StateEntriesRepository } from '../../shared-state/database/state-entries.repository';
import { expiresAfter, LiveValues, StateChange, StoredValue } from '../../shared-state/database/stored-value';
import { DELIVERY_CODE_MAX_ATTEMPTS, DELIVERY_CODE_TTL_SECONDS, deliveryCodeKey } from './delivery-code';
import { DeliveryCodeCheck, DeliveryCodeStore } from './delivery-code-store';

/** The code key's value: what the Redis hash holds. Locked is attempts reaching the maximum, as the script sets it. */
interface StoredCode {
  dispatch: string;
  hash: string;
  attempts: number;
}

function codeOf(stored: StoredValue | undefined): StoredCode | null {
  return stored ? (JSON.parse(stored.value) as StoredCode) : null;
}

/** The Redis issue script as a step: the same dispatch keeps its code (attempts and lock); another replaces it. */
export function issueDeliveryCode(
  live: LiveValues,
  key: string,
  dispatch: string,
  codeHash: string,
  now: Date,
): StateChange<void> {
  if (codeOf(live.get(key))?.dispatch === dispatch) return { result: undefined };
  const code: StoredCode = { dispatch, hash: codeHash, attempts: 0 };
  const stored = { value: JSON.stringify(code), expiresAt: expiresAfter(now, DELIVERY_CODE_TTL_SECONDS * 1000) };
  return { result: undefined, writes: new Map([[key, stored]]) };
}

/**
 * The Redis check script as a step: a match keeps the code; a wrong entry counts (the code keeps its expiry) and the
 * one that reaches the maximum locks it, even for the right code.
 */
export function checkDeliveryCode(
  live: LiveValues,
  key: string,
  dispatch: string,
  codeHash: string,
): StateChange<DeliveryCodeCheck> {
  const stored = live.get(key);
  const code = codeOf(stored);
  if (!stored || code?.dispatch !== dispatch) return { result: { result: 'NOT_ISSUED' } };
  if (code.attempts >= DELIVERY_CODE_MAX_ATTEMPTS) return { result: { result: 'LOCKED' } };
  if (code.hash === codeHash) return { result: { result: 'MATCH' } };
  const attempts = code.attempts + 1;
  const writes = new Map([[key, { value: JSON.stringify({ ...code, attempts }), expiresAt: stored.expiresAt }]]);
  if (attempts >= DELIVERY_CODE_MAX_ATTEMPTS) return { result: { result: 'LOCKED' }, writes };
  return { result: { result: 'MISMATCH', attemptsLeft: DELIVERY_CODE_MAX_ATTEMPTS - attempts }, writes };
}

/** Delivery codes on StateEntry rows (STATE_BACKEND=database), under the Redis key: one locked transaction per call. */
@Injectable()
export class DatabaseDeliveryCodeStore extends DeliveryCodeStore {
  constructor(private readonly entries: StateEntriesRepository) {
    super();
  }

  issue(shipmentId: string, dispatch: string, codeHash: string): Promise<void> {
    const key = deliveryCodeKey(shipmentId);
    const now = new Date();
    return this.entries.change([key], now, (live) => issueDeliveryCode(live, key, dispatch, codeHash, now));
  }

  check(shipmentId: string, dispatch: string, codeHash: string): Promise<DeliveryCodeCheck> {
    const key = deliveryCodeKey(shipmentId);
    return this.entries.change([key], new Date(), (live) => checkDeliveryCode(live, key, dispatch, codeHash));
  }
}
