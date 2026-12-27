import { Inject, Injectable } from '@nestjs/common';
import { Redis } from 'ioredis';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { DELIVERY_CODE_MAX_ATTEMPTS, DELIVERY_CODE_TTL_SECONDS, deliveryCodeKey } from './delivery-code';

export type DeliveryCodeCheck =
  { result: 'MATCH' } | { result: 'NOT_ISSUED' } | { result: 'LOCKED' } | { result: 'MISMATCH'; attemptsLeft: number };

/**
 * The hash of each shipment's delivery code for its current dispatch, with its wrong-entry count, shared by every
 * instance: in Redis, or StateEntry rows with STATE_BACKEND=database (DatabaseDeliveryCodeStore). `dispatch` is the
 * dispatch time in ms, as text.
 */
export abstract class DeliveryCodeStore {
  /**
   * Keeps a code already stored for the same dispatch (a retried job must not reset its attempts or lock); any other
   * dispatch's code is replaced, for DELIVERY_CODE_TTL_SECONDS.
   */
  abstract issue(shipmentId: string, dispatch: string, codeHash: string): Promise<void>;

  /**
   * A match keeps the code (the delivery may still fail to commit); after DELIVERY_CODE_MAX_ATTEMPTS wrong entries the
   * code locks until the next dispatch.
   */
  abstract check(shipmentId: string, dispatch: string, codeHash: string): Promise<DeliveryCodeCheck>;
}

/* KEYS: code. ARGV: dispatch (ms), code hash, TTL ms. Returns 1 when stored, 0 when kept. */
const ISSUE_SCRIPT = `
if redis.call('HGET', KEYS[1], 'dispatch') == ARGV[1] then return 0 end
redis.call('DEL', KEYS[1])
redis.call('HSET', KEYS[1], 'dispatch', ARGV[1], 'hash', ARGV[2], 'attempts', 0, 'locked', 0)
redis.call('PEXPIRE', KEYS[1], ARGV[3])
return 1
`;

/*
 * KEYS: code. ARGV: dispatch (ms), hash of the code entered, attempts allowed.
 * Returns {0, 0} on a match, {1, 0} when no code was issued for this dispatch, {2, 0} when the code is locked (this
 * entry may have used the last attempt), else {3, attempts left}.
 */
const VERIFY_SCRIPT = `
if redis.call('HGET', KEYS[1], 'dispatch') ~= ARGV[1] then return {1, 0} end
if redis.call('HGET', KEYS[1], 'locked') == '1' then return {2, 0} end
if redis.call('HGET', KEYS[1], 'hash') == ARGV[2] then return {0, 0} end
local attempts = redis.call('HINCRBY', KEYS[1], 'attempts', 1)
if attempts >= tonumber(ARGV[3]) then
  redis.call('HSET', KEYS[1], 'locked', 1)
  return {2, 0}
end
return {3, tonumber(ARGV[3]) - attempts}
`;

@Injectable()
export class RedisDeliveryCodeStore extends DeliveryCodeStore {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {
    super();
  }

  async issue(shipmentId: string, dispatch: string, codeHash: string): Promise<void> {
    await this.redis.eval(
      ISSUE_SCRIPT,
      1,
      deliveryCodeKey(shipmentId),
      dispatch,
      codeHash,
      DELIVERY_CODE_TTL_SECONDS * 1000,
    );
  }

  async check(shipmentId: string, dispatch: string, codeHash: string): Promise<DeliveryCodeCheck> {
    const [status, attemptsLeft] = (await this.redis.eval(
      VERIFY_SCRIPT,
      1,
      deliveryCodeKey(shipmentId),
      dispatch,
      codeHash,
      DELIVERY_CODE_MAX_ATTEMPTS,
    )) as [number, number];
    switch (status) {
      case 0:
        return { result: 'MATCH' };
      case 1:
        return { result: 'NOT_ISSUED' };
      case 2:
        return { result: 'LOCKED' };
      case 3:
        return { result: 'MISMATCH', attemptsLeft };
      default:
        throw new Error(`Unexpected delivery code check status ${status}`);
    }
  }
}
