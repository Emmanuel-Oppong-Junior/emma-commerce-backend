import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// The MySQL/MariaDB build (ADR-0018): `npm run generate:mysql` writes its client over the PostgreSQL one in
// src/generated/prisma; `npx prisma generate` (prisma.config.ts) restores the PostgreSQL client.
// Prisma 7 no longer reads .env itself. Variables already set (CI, Docker) win over the file.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/mysql/schema.prisma',
  migrations: {
    path: 'prisma/mysql/migrations',
  },
  // process.env rather than env(): `prisma generate` runs without a database URL. A new MySQL migration is diffed
  // from the migrations, replayed in SHADOW_DATABASE_URL (an empty scratch database), to the schema (CLAUDE.md).
  datasource: { url: process.env.DATABASE_URL, shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL },
});
