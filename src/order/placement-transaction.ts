import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import { isTransientDatabaseError } from '../jobs/transient-retry';

/**
 * Placements of one product queue on its stock, promotion and store counter rows, so with Prisma's defaults (2 s to
 * start, 5 s to finish) the last buyers of a busy sale failed with P2028 instead of getting an order or a refusal.
 */
export const PLACEMENT_TRANSACTION = { maxWait: 10_000, timeout: 15_000 } as const;

export const ORDER_PLACEMENT_BUSY = 'ORDER_PLACEMENT_BUSY';

export function orderPlacementBusy(): HttpException {
  return new ServiceUnavailableException({
    message: 'The order could not be placed right now: try again with the same idempotencyKey',
    extensions: { reason: ORDER_PLACEMENT_BUSY },
  });
}

/**
 * Runs a placement; a busy or unreachable database becomes 503 ORDER_PLACEMENT_BUSY. A timed-out transaction rolled
 * back, but a connection lost at commit may have placed it, so retries carry the same idempotency key.
 */
export async function placeOrBusy<T>(placement: () => Promise<T>): Promise<T> {
  try {
    return await placement();
  } catch (error) {
    if (isTransientDatabaseError(error)) throw orderPlacementBusy();
    throw error;
  }
}
