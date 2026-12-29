import { Prisma } from '../../src/generated/prisma/client';
import { BUILD_DIALECT } from '../../src/prisma/dialects/build-dialect';

function guardsInstalled(): boolean {
  const state = process.env.E2E_DATABASE_GUARDS;
  if (state !== 'installed' && state !== 'missing') {
    throw new Error(
      'E2E_DATABASE_GUARDS is not set: test/global-setup.ts finds the guard triggers before the specs run',
    );
  }
  return state === 'installed';
}

/**
 * `it` for a test that probes a database guard trigger, skipped on a MySQL database where prisma/mysql/guards.sql is not
 * installed (ADR-0018 §6; test/global-setup.ts reads which). PostgreSQL's migrations always create the guards.
 */
export const itWhereGuarded: jest.It = guardsInstalled() ? it : it.skip;

/**
 * Where a driver error's cause (meta.driverAdapterError.cause) holds the SQLSTATE a guard raises: the pg adapter
 * reports it as the code, the mariadb adapter as `state` next to MySQL's errno (1644 for every SIGNAL).
 */
export const SQLSTATE_FIELD = BUILD_DIALECT === 'postgresql' ? 'originalCode' : 'state';

/**
 * The database's own message for a change a guard refused. The pg adapter reports a restrict_violation as a foreign key
 * error whose message is generic, so the guard's text is read from the driver error.
 */
export async function refusalMessage(operation: Promise<unknown>): Promise<string> {
  const error = await operation.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw new Error(`Expected a refusal, got ${error}`);
  const meta = error.meta as { driverAdapterError?: { cause?: { originalMessage?: string } } } | undefined;
  return meta?.driverAdapterError?.cause?.originalMessage ?? error.message;
}
