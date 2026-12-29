import { PrismaClient } from '../../src/generated/prisma/client';
import { BUILD_DIALECT } from '../../src/prisma/dialects/build-dialect';
import { driverAdapterFor } from '../../src/prisma/dialects/driver-adapter';
import { faker } from '@faker-js/faker';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is not set; the seeder needs a database to write to.');

const prisma = new PrismaClient({ adapter: driverAdapterFor(connectionString, BUILD_DIALECT) });
export { prisma, faker };
