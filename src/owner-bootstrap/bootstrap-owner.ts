import { existsSync } from 'node:fs';
import { PrismaClient } from '../generated/prisma/client';
import { BUILD_DIALECT } from '../prisma/dialects/build-dialect';
import { driverAdapterFor } from '../prisma/dialects/driver-adapter';
import { BcryptService } from '../iam/hashing/bcrypt.service';
import { bootstrapOwner, OwnerBootstrapRefused, parseOwnerBootstrapInput } from './owner-bootstrap';

// Creates the first Owner of a new store, nothing else. Reads DATABASE_URL, OWNER_EMAIL, OWNER_PASSWORD and OWNER_NAME
// from the environment (or .env), so the password never sits in the shell history or the process list.
// Usage: npm run bootstrap:owner   (production image: node dist/owner-bootstrap/bootstrap-owner.js)
async function main(): Promise<void> {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new OwnerBootstrapRefused('DATABASE_URL is not set');
  const input = await parseOwnerBootstrapInput({
    email: process.env.OWNER_EMAIL,
    password: process.env.OWNER_PASSWORD,
    name: process.env.OWNER_NAME,
  });
  const prisma = new PrismaClient({ adapter: driverAdapterFor(connectionString, BUILD_DIALECT) });
  try {
    const hashing = new BcryptService();
    const { userId } = await bootstrapOwner(prisma, input, (password) => hashing.hash(password));
    console.log(`Owner created (user ${userId}). Sign in and enrol two-factor authentication to start.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof OwnerBootstrapRefused ? `Refused: ${error.message}` : error);
  process.exit(1);
});
