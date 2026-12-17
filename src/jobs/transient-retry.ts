import { Prisma } from '../generated/prisma/client';

/**
 * Prisma codes of a database that was busy or briefly unreachable, not of a query that is wrong: pool timeout (P2024),
 * a transaction that could not start or timed out (P2028), server unreachable, timed out or gone (P1001, P1002,
 * P1008, P1017).
 */
const TRANSIENT_PRISMA_CODES = new Set(['P2024', 'P2028', 'P1001', 'P1002', 'P1008', 'P1017']);

// node-postgres pool messages (driver adapter) when no connection could be had or it dropped.
const TRANSIENT_DRIVER_MESSAGE = /timeout exceeded when trying to connect|connection terminated unexpectedly/i;

export function isTransientDatabaseError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) return TRANSIENT_PRISMA_CODES.has(error.code);
  if (error instanceof Prisma.PrismaClientInitializationError) return true;
  return error instanceof Error && TRANSIENT_DRIVER_MESSAGE.test(error.message);
}

export interface TransientRetryOptions {
  /** Wait before each retry; its length is the number of retries. */
  delaysMs: readonly number[];
  onRetry: (error: Error, retry: number) => void;
  sleep?: (ms: number) => Promise<void>;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Runs `work`, running it again after each delay while it fails with a transient database error. */
export async function retryTransientDatabaseErrors<T>(
  work: () => Promise<T>,
  { delaysMs, onRetry, sleep = wait }: TransientRetryOptions,
): Promise<T> {
  for (let retry = 0; ; retry += 1) {
    try {
      return await work();
    } catch (error) {
      if (retry >= delaysMs.length || !isTransientDatabaseError(error)) throw error;
      onRetry(error as Error, retry + 1);
      await sleep(delaysMs[retry]);
    }
  }
}
