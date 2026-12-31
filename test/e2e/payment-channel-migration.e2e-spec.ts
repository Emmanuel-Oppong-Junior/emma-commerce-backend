import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestApp } from '../helpers/app.helper';
import { migrationSql, migrationSqlFrom, ScratchSchema } from '../helpers/migration.helper';
import { describeOnPostgres } from '../helpers/postgres-only.helper';

const BEFORE = '20261228200000_access_permissions';
const MIGRATION = '20261229100000_payment_channel_enum';
const REPORT = join(__dirname, '../../scripts/reports/payment-channel-migration-report.sql');

// The free-text channels attempts carried before P11-P.6: the app's upper-case values, the demo seeder's lower-case
// ones, variants of spelling, and two it cannot map (an unknown text, and cash on a Paystack attempt).
const LEGACY_DATA = `
INSERT INTO "User" ("id", "email", "updatedAt") VALUES ('u1', 'legacy-channels@test.local', now());
INSERT INTO "Order" ("id", "orderNumber", "userId", "currency", "pricingVersion", "subtotal", "discountTotal", "taxTotal",
                     "shippingTotal", "grandTotal", "status", "contactEmail", "contactPhone", "updatedAt") VALUES
  ('o1', 1, 'u1', 'GHS', 5, 100, 0, 0, 0, 100, 'PLACED', 'legacy-channels@test.local', '+233200000000', now());
INSERT INTO "PaymentIntent" ("id", "orderId", "amount", "updatedAt") VALUES ('pi1', 'o1', 100, now());
INSERT INTO "PaymentAttempt" ("id", "intentId", "provider", "amount", "channel", "status", "updatedAt") VALUES
  ('pa_card_app', 'pi1', 'PAYSTACK', 100, 'CARD', 'FAILED', now()),
  ('pa_card_seed', 'pi1', 'PAYSTACK', 100, 'card', 'FAILED', now()),
  ('pa_momo_seed', 'pi1', 'PAYSTACK', 100, ' Mobile-Money ', 'FAILED', now()),
  ('pa_momo_short', 'pi1', 'PAYSTACK', 100, 'momo', 'FAILED', now()),
  ('pa_cod_app', 'pi1', 'CASH_ON_DELIVERY', 100, 'CASH_ON_DELIVERY', 'FAILED', now()),
  ('pa_cod_seed', 'pi1', 'CASH_ON_DELIVERY', 100, 'cash', 'FAILED', now()),
  ('pa_store_cash', 'pi1', 'IN_STORE', 100, 'CASH', 'FAILED', now()),
  ('pa_store_momo', 'pi1', 'IN_STORE', 100, 'MOBILE_MONEY', 'FAILED', now()),
  ('pa_unknown', 'pi1', 'PAYSTACK', 100, 'bank_transfer', 'FAILED', now()),
  ('pa_wrong', 'pi1', 'PAYSTACK', 100, 'cash', 'FAILED', now());
`;

// Replays PostgreSQL migrations: MySQL's history starts at its own baseline (ADR-0018 §5).
describeOnPostgres('Payment channel enum migration (P11-P.6, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let legacy: ScratchSchema;

  const channels = () =>
    legacy.query<{ id: string; channel: string | null; legacyChannel: string | null }>(
      `SELECT id, channel::text, "legacyChannel" FROM "PaymentAttempt" ORDER BY id`,
    );

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    legacy = new ScratchSchema(prisma, 'legacy_payment_channel', { withPublic: true });
    await legacy.recreate();
    await legacy.migrateTo(BEFORE);
    await legacy.exec(LEGACY_DATA);
    await legacy.exec(migrationSql(MIGRATION));
  });

  afterAll(async () => {
    await legacy.drop();
    await app.close();
  });

  it('maps every known text to the channel its provider takes and keeps the rest as legacy text', async () => {
    expect(await channels()).toEqual([
      { id: 'pa_card_app', channel: 'CARD', legacyChannel: null },
      { id: 'pa_card_seed', channel: 'CARD', legacyChannel: null },
      { id: 'pa_cod_app', channel: 'CASH', legacyChannel: null },
      { id: 'pa_cod_seed', channel: 'CASH', legacyChannel: null },
      { id: 'pa_momo_seed', channel: 'MOBILE_MONEY', legacyChannel: null },
      { id: 'pa_momo_short', channel: 'MOBILE_MONEY', legacyChannel: null },
      { id: 'pa_store_cash', channel: 'CASH', legacyChannel: null },
      { id: 'pa_store_momo', channel: 'MOBILE_MONEY', legacyChannel: null },
      { id: 'pa_unknown', channel: null, legacyChannel: 'bank_transfer' },
      { id: 'pa_wrong', channel: null, legacyChannel: 'cash' },
    ]);
  });

  it('is safe to re-run, the report reads it, and the CHECK refuses a channel the provider never takes', async () => {
    const first = await channels();

    await legacy.exec(migrationSqlFrom(MIGRATION, '-- Backfill'));

    expect(await channels()).toEqual(first);
    await expect(legacy.exec(readFileSync(REPORT, 'utf8'))).resolves.toBeUndefined();
    const insert = (provider: string, channel: string) =>
      legacy.exec(
        `INSERT INTO "PaymentAttempt" ("id", "intentId", "provider", "amount", "channel", "status", "updatedAt")
         VALUES ('x', 'pi1', '${provider}', 100, ${channel}, 'FAILED', now())`,
      );
    await expect(insert('PAYSTACK', `'CASH'`)).rejects.toThrow(/PaymentAttempt_channel_check/);
    await expect(insert('CASH_ON_DELIVERY', `'CARD'`)).rejects.toThrow(/PaymentAttempt_channel_check/);
    await expect(insert('PAYSTACK', 'NULL')).rejects.toThrow(/PaymentAttempt_channel_check/);
    await expect(insert('IN_STORE', `'MOBILE_MONEY'`)).resolves.toBeUndefined();
  });
});
