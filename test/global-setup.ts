import * as dotenv from 'dotenv';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient } from '../src/generated/prisma/client';
import { BUILD_DIALECT } from '../src/prisma/dialects/build-dialect';
import { driverAdapterFor } from '../src/prisma/dialects/driver-adapter';
import {
  GUARDS_FILE,
  GuardTrigger,
  guardsState,
  INSTALLED_TRIGGERS_SQL,
  parseGuards,
} from '../src/prisma/dialects/mysql-guards';
import { assertTestDatabaseUrl } from './helpers/test-database-guard';

/**
 * Finds out once per run whether the database guard triggers are there, for the specs that probe them
 * (test/helpers/guards.helper.ts): always on PostgreSQL, whose migrations create them; on MySQL when
 * prisma/mysql/guards.sql is installed (ADR-0018 §6). Some of them only is a broken database: the run stops.
 */
export default async function globalSetup(): Promise<void> {
  const envTestPath = resolve(__dirname, '..', '.env.test');
  if (!existsSync(envTestPath)) throw new Error(`Missing ${envTestPath}. Create it from .env.test.example first.`);
  dotenv.config({ path: envTestPath, override: true, quiet: true });
  const url = process.env.DATABASE_URL;
  assertTestDatabaseUrl(url);
  if (BUILD_DIALECT === 'postgresql') {
    process.env.E2E_DATABASE_GUARDS = 'installed';
    return;
  }
  const prisma = new PrismaClient({ adapter: driverAdapterFor(url as string, BUILD_DIALECT) });
  try {
    const triggers = await prisma.$queryRawUnsafe<GuardTrigger[]>(INSTALLED_TRIGGERS_SQL);
    const guards = parseGuards(readFileSync(resolve(__dirname, '..', GUARDS_FILE), 'utf8'));
    const { state, problems } = guardsState(guards, triggers);
    if (state === 'partial') throw new Error(`The e2e database holds some guard triggers only: ${problems.join('; ')}`);
    process.env.E2E_DATABASE_GUARDS = state;
  } finally {
    await prisma.$disconnect();
  }
}
