# MySQL e2e baseline (P12-D.2)

Date: 2026-12-26/27. The first full runs of the e2e suite on MySQL 8.4 and MariaDB 10.11 (ADR-0018 rule 9), on branch
`feat/P12-D.2-mysql-baseline` (dev 107714d plus P12-D.2). **The failures are expected**: they are the work of P12-D.3 to
D.8. Each of those tasks re-runs the suite on both databases and updates the numbers here, so this page measures their
progress. For comparison, PostgreSQL 16 passed 1,372 of 1,378 on dev f6c54a6 (the wave 2 gates).

## How it ran

- `E2E_DB=mysql84 bash scripts/e2e/run.sh emma_p12d2_test 5 --json --outputFile=/dev/stdout`, then the same with
  `E2E_DB=mariadb1011`. The counts below come from Jest's JSON report.
- Servers: `mysql:8.4` (8.4.13, binary log on) and `mariadb:10.11` (10.11.20) in `emma-e2e-mysql84` and
  `emma-e2e-mariadb1011`, `utf8mb4_bin` by default, commits flushed once a second. The runner reaches them over the
  `emma-e2e` Docker network.
- In the runner: the MySQL client (`npm run generate:mysql`), `prisma/mysql/migrations`, `npm run drift:mysql`
  (**no drift on either**; this setup took 2 minutes on MySQL, 5 on MariaDB with the first start of its container),
  then the suite with `STATE_BACKEND=database`: jobs in `BackgroundJob`/`JobSchedule`. Redis still holds the caches,
  rate limits and security state until P12-R.2/R.3.
- Other lanes ran e2e suites on the same machine, so durations are rough.

## Totals

| | MySQL 8.4 | MariaDB 10.11 |
|---|---|---|
| Spec files passing | 3 of 130 | 3 of 130 |
| Tests passing | 28 of 1,378 | 28 of 1,378 |
| Tests failing | 1,350 | 1,350 |

## What fails, by cause

- **Slug left empty.** On PostgreSQL a trigger fills an empty `slug` from the name when a product, category,
  sub-category, brand or collection is inserted. MySQL has no such trigger yet, so every insert that leaves the slug
  empty breaks its `*_slug_check`. `seedMinimal`, which most suites call in `beforeAll`, creates a brand, so almost
  every suite stops at `Brand_slug_check` before it reaches what it tests (tag, category and sub-category stop at
  `Category_slug_check`; two category tests get it as the API's error). **This hides everything behind it**: P12-D.3's
  slugs come first, and the probe below shows what fails once they exist.
- **PostgreSQL migration specs.** 8 specs replay PostgreSQL migrations in a scratch schema (`ScratchSchema`:
  `CREATE SCHEMA`, `search_path`, `DROP SCHEMA ... CASCADE`). They test the PostgreSQL history and stay
  PostgreSQL-only (P12-D.9: skip them on MySQL).
- **BullMQ-only specs.** outbox, observability, repeatable-jobs and scheduler look up BullMQ queues
  (`getQueueToken`), which `STATE_BACKEND=database` does not register. They need a database-mode variant or a skip in
  database mode (P12-R.3/D.9).
- **PostgreSQL SQL in the spec.** database-session reads `current_setting('jit')`, PostgreSQL's JIT switch.

| Cause | Task | MySQL 8.4 tests | MariaDB 10.11 tests |
|---|---|---|---|
| Slug left empty (no slug trigger) | P12-D.3 | 1,300 | 1,300 |
| PostgreSQL migration spec | P12-D.9: skip on MySQL | 38 | 38 |
| BullMQ-only spec | P12-R.3 / D.9 | 11 | 11 |
| PostgreSQL SQL in the spec | P12-D.8 | 1 | 1 |

**Slug left empty (no slug trigger)** (tests on MySQL 8.4 / MariaDB 10.11):

- 1,256 / 1,256: Brand_slug_check (no trigger fills the slug) (account-basics, account-closure, analytics-cost-snapshot, analytics-reports, analytics-revenue, audit-log, auth, brand-names, and 103 more)
- 42 / 42: Category_slug_check (no trigger fills the slug) (category, sub-category, tag)
- 2 / 2: the API create answers the slug CHECK error (category)

**PostgreSQL migration spec** (tests on MySQL 8.4 / MariaDB 10.11):

- 38 / 38: ScratchSchema replays PostgreSQL migrations (content-seo-migration, delivery-zones-migration, payment-channel-migration, pickup-points-migration, promotions-migration, returns-migration, stock-ledger-migration, variant-migration)

**BullMQ-only spec** (tests on MySQL 8.4 / MariaDB 10.11):

- 5 / 5: BullQueue_notifications (no BullMQ with STATE_BACKEND=database) (outbox, scheduler)
- 3 / 3: BullQueue_maintenance (no BullMQ with STATE_BACKEND=database) (repeatable-jobs, scheduler)
- 2 / 2: BullQueue_webhooks (no BullMQ with STATE_BACKEND=database) (observability, scheduler)
- 1 / 1: BullQueue_imports (no BullMQ with STATE_BACKEND=database) (scheduler)

**PostgreSQL SQL in the spec** (tests on MySQL 8.4 / MariaDB 10.11):

- 1 / 1: database-session.e2e-spec.ts:19: FUNCTION emma_p12d2_test.current_setting does not exist (database-session)

## Behind the slugs: a probe

To see what P12-D.3 will uncover, 10 spec files ran once more on MySQL 8.4 with throwaway slug triggers, created as
root after the migration (every empty slug became `s-` and a UUID; not D.3's implementation, and not committed).
38 of 227 tests passed:

| Spec | Pass / fail | First thing that fails, where |
|---|---|---|
| user-account | 13 / 0 | |
| payment-ledger | 7 / 1 | the delete-refusing ledger trigger it expects (D.3 guards) |
| returns | 8 / 5 | `inspectReturn`, `refundReturn`, `restockVariant` answer 500 (raw query failed) on their restock and refund paths (D.4, D.5) |
| imports | 4 / 10 | validation jobs fail on `= ANY(?::text[])` in `src/imports/import-facts.repository.ts` (D.7) |
| order | 4 / 16 | `createOrder` answers 500: `FOR NO KEY UPDATE` in `src/order/order.repository.ts` (D.5) |
| stock-ledger | 1 / 15 | mostly the same order placement (D.5) |
| reviews | 1 / 19 | `createReview` answers 500: `::numeric` in `src/review/review.repository.ts`; `= ANY(?)` in `src/products/loaders/reviews.loader.ts` (D.8) |
| purchasing | 0 / 20 | `createStockLocation` in `beforeAll`: `regexp_replace(..., 'g')`, `btrim` in `src/inventory/locations/stock-locations.repository.ts` (D.4) |
| analytics-reports | 0 / 15 | `::date` in `src/analytics/rollup/analytics-rollup.repository.ts` (D.7) |
| product-search | 0 / 88 | its `beforeAll` (fixtures only) passed the 60 s hook timeout as the probe's first spec file on a loaded machine: inconclusive (D.6 owns the search) |

The same casts and lock clauses appear across the modules D.4-D.8 list (`= ANY(...::text[])` also in stock-takes,
purchasing cost and order placement), so each lane can expect the pattern above in its own specs.

## P12-D.6: product search (2026-12-29)

Branch `feat/P12-D.6-mysql-search` with P12-D.3's slug commit (4591fa1) merged, run with
`E2E_DB=mysql84|mariadb1011 bash scripts/e2e/run.sh emma_p12d6_test 6 <specs>` (drift 0 on both). The specs that
exercise search, filters, sorts, facets, suggestions or synonyms, and those of the catalogue writes that keep
`Product.searchText`. Every search, facet, suggestion and synonym query passes on both databases; what still fails is
outside the search port. On MySQL the name fallback has no typo tolerance (ADR-0018 §8), so the typo cases of
product-search assert parts of words there.

| Spec | MySQL 8.4 pass / fail | MariaDB 10.11 pass / fail | What fails, where |
|---|---|---|---|
| product-search | 87 / 1 | 87 / 1 | `Product.inStock`: `::int` in `src/products/loaders/variant-summary.loader.ts` (D.8) |
| product-search-text | 5 / 1 | 5 / 1 | the brand rename: `regexp_replace(..., 'g')`, `btrim` in `BrandRepository.assertNameFree` (D.8) |
| catalogue-visibility | 31 / 0 | 31 / 0 | |
| tag | 21 / 0 | 21 / 0 | |
| category | 14 / 0 | 14 / 0 | |
| sub-category | 10 / 0 | 10 / 0 | |
| content | 18 / 3 | 18 / 3 | product created with opening stock (stock ledger, D.4); `createBrand` (D.8); content pages count catalogue purge events, which MySQL does not record (ADR-0018 §6) |
| catalogue | 6 / 3 | 6 / 3 | `inStock`/`priceRange`: the variant-summary loader (D.8) |
| cdn-caching | 13 / 2 | 13 / 2 | the same loader (D.8) |
| graphql-hardening | 11 / 1 | 11 / 1 | `Product.reviews`: `= ANY(?)` in `src/products/loaders/reviews.loader.ts` (D.8) |
| product-status | 5 / 1 | 5 / 1 | product created with opening stock (D.4) |
| catalogue-delete-guards | 5 / 1 | 5 / 1 | reads `pg_constraint` (D.8) |
| brand-names | 0 / 3 | 0 / 3 | `BrandRepository.assertNameFree` (D.8) |
| imports | 4 / 10 | 4 / 10 | `= ANY(?::text[])` in `src/imports/import-facts.repository.ts` (D.7) |
| stock-ledger | 1 / 15 | 1 / 15 | order placement: `FOR NO KEY UPDATE` (D.5) |
| sku-checkout | 0 / 8 | 0 / 8 | `beforeAll`: product created with opening stock (D.4); on MariaDB the hook timed out first on a loaded machine |

## Test code that only means something on PostgreSQL

**Migration tests.** 12 spec files replay PostgreSQL migrations in a scratch schema (`test/helpers/migration.helper.ts`,
`ScratchSchema`) to test their backfills: the 8 `*-migration` specs and parts of order-lifecycle, order-totals,
partial-refunds and price-history. They test the PostgreSQL history and stay PostgreSQL-only: P12-D.9 should skip them
on MySQL rather than port them.

**Raw SQL in specs** (the harness plumbing in `test/helpers/db.helper.ts` is done: table resets, the staff membership
backfill, order numbers):

| Spec | Statement | MySQL | Task |
|---|---|---|---|
| catalogue-delete-guards | `INSERT ... SELECT` into StockLevel; `pg_constraint` (`conrelid::regclass`, `confdeltype`) to read delete rules | the insert is portable; the delete rules need `information_schema.REFERENTIAL_CONSTRAINTS` | D.8 |
| counter-returns | `"createdAt" - interval '2 days'` | `INTERVAL 2 DAY` or a parameter | D.5 |
| database-session | `current_setting('jit')` | PostgreSQL-only (checks JIT is off); a MySQL twin would check the session settings | D.8 |
| db-indexes | `pg_indexes`, `EXPLAIN` plans (10 statements) | PostgreSQL-only; a MySQL twin would read `information_schema.STATISTICS` | D.8 |
| loyalty | `UPDATE`/`DELETE` on LoyaltyTransaction expecting the append-only trigger | needs the guard triggers | D.3 |
| payment-webhook | `TRUNCATE "WebhookEvent"` | runs (no foreign key refers to it) | - |
| price-history | `UPDATE`/`DELETE` on PriceChange expecting the append-only trigger | needs the guard triggers | D.3 |
| rbac | the staff_roles migration's backfill, twice | PostgreSQL-only (tests that migration) | D.9 skip |
| serial-units | `UPDATE` on SerialUnitEvent expecting the append-only trigger | needs the guard triggers | D.3 |
| stock-adjustments, stock-reconciliation | `UPDATE "StockLevel"` to plant a mismatch | runs | - |
| stock-ledger, stock-writes | `UPDATE "StockLevel"` expecting a CHECK refusal named in the message | runs: MySQL names the constraint too | - |
| store | `INSERT INTO "Store"` expecting a refusal | runs | - |

## Notes on the harness

- **Resetting tables.** `resetDb` empties the ledgers with one `TRUNCATE` on PostgreSQL (it fires no delete trigger).
  On MySQL `TRUNCATE` is DDL and took 1.7 s per table on MySQL 8.4 in Docker (20 s for the stock tables alone), so the
  MySQL path deletes the rows in one transaction with foreign key checks off. If P12-D.3 installs its delete-refusing
  guard triggers in the e2e database, this path needs a way past them.
- **Speed.** Prisma takes more round trips per write on MySQL than on PostgreSQL: no `RETURNING`, so a create is
  `BEGIN`, insert, select, `COMMIT`, and the mariadb driver prepares every statement anew (the adapter sets
  `prepareCacheLength` to 0). Through the published port a round trip costs about 3 ms, on the `emma-e2e` network
  0.4 ms, hence the network. The containers also flush commits once a second instead of fsyncing each
  (`innodb_flush_log_at_trx_commit=2`, `sync_binlog=0`): the data is throwaway and fsync is slow on Docker's disk.
- **Durations.** Failing spec files took about 15-30 s each on MySQL 8.4 (PostgreSQL: 10-80 s, passing). The MariaDB
  run shared the machine with other lanes' suites and one spec file spanned a host sleep, so its durations say
  nothing; P12-D.9 should measure both in CI before choosing shards.
- **Containers.** run.sh creates `emma-e2e-mysql84` (port 3307) and `emma-e2e-mariadb1011` (port 3308) when missing,
  with the throwaway credentials `e2e`/`e2e`, and gives the `e2e` user rights on the `_test` database only, as a shared
  host would (no `SUPER`, no other database).
- **Drift.** `npm run drift:mysql` checks what Prisma compares (its diff from the database to
  `prisma/mysql/schema.prisma` may only drop the emulated indexes and generated columns) and what it cannot see: CHECK
  constraint names, collations, index kinds, generated columns and the 4,096 `TransactionLock` rows, against
  `prisma/mysql/emulation.json`.

## Per spec file

| Spec | MySQL 8.4 pass / fail | MariaDB 10.11 pass / fail | Causes |
|---|---|---|---|
| account-basics | 0 / 6 | 0 / 6 | Slug left empty (no slug trigger) |
| account-closure | 0 / 12 | 0 / 12 | Slug left empty (no slug trigger) |
| address | 15 / 0 | 15 / 0 |  |
| analytics-cost-snapshot | 0 / 3 | 0 / 3 | Slug left empty (no slug trigger) |
| analytics-reports | 0 / 15 | 0 / 15 | Slug left empty (no slug trigger) |
| analytics-revenue | 0 / 4 | 0 / 4 | Slug left empty (no slug trigger) |
| audit-log | 0 / 10 | 0 / 10 | Slug left empty (no slug trigger) |
| auth | 0 / 31 | 0 / 31 | Slug left empty (no slug trigger) |
| brand-names | 0 / 3 | 0 / 3 | Slug left empty (no slug trigger) |
| cart | 0 / 10 | 0 / 10 | Slug left empty (no slug trigger) |
| catalogue-delete-guards | 0 / 6 | 0 / 6 | Slug left empty (no slug trigger) |
| catalogue-visibility | 0 / 31 | 0 / 31 | Slug left empty (no slug trigger) |
| catalogue | 0 / 9 | 0 / 9 | Slug left empty (no slug trigger) |
| category | 1 / 13 | 1 / 13 | Slug left empty (no slug trigger) |
| cdn-caching | 0 / 15 | 0 / 15 | Slug left empty (no slug trigger) |
| cdn-purge | 0 / 7 | 0 / 7 | Slug left empty (no slug trigger) |
| checkout-pricing | 0 / 6 | 0 / 6 | Slug left empty (no slug trigger) |
| checkout-quote | 0 / 18 | 0 / 18 | Slug left empty (no slug trigger) |
| cod-cash | 0 / 12 | 0 / 12 | Slug left empty (no slug trigger) |
| cod-risk | 0 / 26 | 0 / 26 | Slug left empty (no slug trigger) |
| content-seo-migration | 0 / 3 | 0 / 3 | PostgreSQL migration spec |
| content | 0 / 21 | 0 / 21 | Slug left empty (no slug trigger) |
| counter-returns | 0 / 5 | 0 / 5 | Slug left empty (no slug trigger) |
| counter-sale | 0 / 16 | 0 / 16 | Slug left empty (no slug trigger) |
| coupon-usage | 0 / 3 | 0 / 3 | Slug left empty (no slug trigger) |
| customer-messages | 0 / 10 | 0 / 10 | Slug left empty (no slug trigger) |
| database-jobs | 0 / 8 | 0 / 8 | Slug left empty (no slug trigger) |
| database-session | 0 / 1 | 0 / 1 | PostgreSQL SQL in the spec |
| db-indexes | 0 / 4 | 0 / 4 | Slug left empty (no slug trigger) |
| delivery-rates | 0 / 18 | 0 / 18 | Slug left empty (no slug trigger) |
| delivery-slots | 0 / 9 | 0 / 9 | Slug left empty (no slug trigger) |
| delivery-zones-migration | 0 / 3 | 0 / 3 | PostgreSQL migration spec |
| dev-providers | 0 / 3 | 0 / 3 | Slug left empty (no slug trigger) |
| disputes | 0 / 9 | 0 / 9 | Slug left empty (no slug trigger) |
| email-verification | 0 / 15 | 0 / 15 | Slug left empty (no slug trigger) |
| failed-jobs | 0 / 5 | 0 / 5 | Slug left empty (no slug trigger) |
| fulfilment-locations | 0 / 14 | 0 / 14 | Slug left empty (no slug trigger) |
| ghana-address | 0 / 20 | 0 / 20 | Slug left empty (no slug trigger) |
| graphql-hardening | 0 / 12 | 0 / 12 | Slug left empty (no slug trigger) |
| guest-checkout | 0 / 23 | 0 / 23 | Slug left empty (no slug trigger) |
| imports | 0 / 14 | 0 / 14 | Slug left empty (no slug trigger) |
| in-app-feed | 0 / 5 | 0 / 5 | Slug left empty (no slug trigger) |
| lots | 0 / 15 | 0 / 15 | Slug left empty (no slug trigger) |
| low-stock-digest | 0 / 8 | 0 / 8 | Slug left empty (no slug trigger) |
| loyalty | 0 / 13 | 0 / 13 | Slug left empty (no slug trigger) |
| mfa | 0 / 18 | 0 / 18 | Slug left empty (no slug trigger) |
| money-api | 0 / 11 | 0 / 11 | Slug left empty (no slug trigger) |
| notification-preferences | 0 / 7 | 0 / 7 | Slug left empty (no slug trigger) |
| notifications-queue | 0 / 4 | 0 / 4 | Slug left empty (no slug trigger) |
| observability | 2 / 1 | 2 / 1 | BullMQ-only spec |
| order-expiry | 0 / 4 | 0 / 4 | Slug left empty (no slug trigger) |
| order-lifecycle | 0 / 14 | 0 / 14 | Slug left empty (no slug trigger) |
| order-list | 0 / 5 | 0 / 5 | Slug left empty (no slug trigger) |
| order-search | 0 / 18 | 0 / 18 | Slug left empty (no slug trigger) |
| order-status | 0 / 5 | 0 / 5 | Slug left empty (no slug trigger) |
| order-totals | 0 / 9 | 0 / 9 | Slug left empty (no slug trigger) |
| order | 0 / 20 | 0 / 20 | Slug left empty (no slug trigger) |
| outbox | 1 / 4 | 1 / 4 | BullMQ-only spec |
| owner-bootstrap | 3 / 0 | 3 / 0 |  |
| partial-refunds | 0 / 15 | 0 / 15 | Slug left empty (no slug trigger) |
| partial-updates | 0 / 3 | 0 / 3 | Slug left empty (no slug trigger) |
| payment-channel-migration | 0 / 2 | 0 / 2 | PostgreSQL migration spec |
| payment-cod | 0 / 11 | 0 / 11 | Slug left empty (no slug trigger) |
| payment-initiate | 0 / 13 | 0 / 13 | Slug left empty (no slug trigger) |
| payment-ledger | 0 / 8 | 0 / 8 | Slug left empty (no slug trigger) |
| payment-reconciliation | 0 / 5 | 0 / 5 | Slug left empty (no slug trigger) |
| payment-return | 0 / 11 | 0 / 11 | Slug left empty (no slug trigger) |
| payment-settings | 0 / 13 | 0 / 13 | Slug left empty (no slug trigger) |
| payment-verify | 0 / 13 | 0 / 13 | Slug left empty (no slug trigger) |
| payment-webhook | 0 / 8 | 0 / 8 | Slug left empty (no slug trigger) |
| pickup-points-migration | 0 / 3 | 0 / 3 | PostgreSQL migration spec |
| pickup-points | 0 / 3 | 0 / 3 | Slug left empty (no slug trigger) |
| price-history | 0 / 13 | 0 / 13 | Slug left empty (no slug trigger) |
| price-lists | 0 / 24 | 0 / 24 | Slug left empty (no slug trigger) |
| product-questions | 0 / 8 | 0 / 8 | Slug left empty (no slug trigger) |
| product-search | 0 / 88 | 0 / 88 | Slug left empty (no slug trigger) |
| product-status | 0 / 6 | 0 / 6 | Slug left empty (no slug trigger) |
| product-types | 0 / 10 | 0 / 10 | Slug left empty (no slug trigger) |
| promotion-bxgy-tiers | 0 / 12 | 0 / 12 | Slug left empty (no slug trigger) |
| promotion-flash-sales | 0 / 7 | 0 / 7 | Slug left empty (no slug trigger) |
| promotion-free-shipping | 0 / 8 | 0 / 8 | Slug left empty (no slug trigger) |
| promotion-limits | 0 / 7 | 0 / 7 | Slug left empty (no slug trigger) |
| promotion-stacking | 0 / 3 | 0 / 3 | Slug left empty (no slug trigger) |
| promotions-migration | 0 / 7 | 0 / 7 | PostgreSQL migration spec |
| promotions | 0 / 12 | 0 / 12 | Slug left empty (no slug trigger) |
| proof-of-delivery | 0 / 5 | 0 / 5 | Slug left empty (no slug trigger) |
| purchasing | 0 / 20 | 0 / 20 | Slug left empty (no slug trigger) |
| rbac | 0 / 17 | 0 / 17 | Slug left empty (no slug trigger) |
| recently-viewed | 0 / 5 | 0 / 5 | Slug left empty (no slug trigger) |
| redis-throttler | 6 / 0 | 6 / 0 |  |
| referrals | 0 / 8 | 0 / 8 | Slug left empty (no slug trigger) |
| refund-visibility | 0 / 9 | 0 / 9 | Slug left empty (no slug trigger) |
| refunds | 0 / 13 | 0 / 13 | Slug left empty (no slug trigger) |
| related-products | 0 / 5 | 0 / 5 | Slug left empty (no slug trigger) |
| repeatable-jobs | 0 / 1 | 0 / 1 | BullMQ-only spec |
| rest-routes | 0 / 13 | 0 / 13 | Slug left empty (no slug trigger) |
| returns-migration | 0 / 3 | 0 / 3 | PostgreSQL migration spec |
| returns | 0 / 13 | 0 / 13 | Slug left empty (no slug trigger) |
| review-coupon | 0 / 14 | 0 / 14 | Slug left empty (no slug trigger) |
| review-privacy | 0 / 5 | 0 / 5 | Slug left empty (no slug trigger) |
| reviews | 0 / 20 | 0 / 20 | Slug left empty (no slug trigger) |
| riders | 0 / 8 | 0 / 8 | Slug left empty (no slug trigger) |
| saved-carts | 0 / 9 | 0 / 9 | Slug left empty (no slug trigger) |
| scheduler | 0 / 5 | 0 / 5 | BullMQ-only spec |
| serial-units | 0 / 20 | 0 / 20 | Slug left empty (no slug trigger) |
| shipment-tracking | 0 / 3 | 0 / 3 | Slug left empty (no slug trigger) |
| sign-in-lockout | 0 / 3 | 0 / 3 | Slug left empty (no slug trigger) |
| sku-checkout | 0 / 8 | 0 / 8 | Slug left empty (no slug trigger) |
| sms-notifications | 0 / 2 | 0 / 2 | Slug left empty (no slug trigger) |
| split-shipments | 0 / 11 | 0 / 11 | Slug left empty (no slug trigger) |
| stock-adjustments | 0 / 7 | 0 / 7 | Slug left empty (no slug trigger) |
| stock-ledger-migration | 0 / 9 | 0 / 9 | PostgreSQL migration spec |
| stock-ledger | 0 / 16 | 0 / 16 | Slug left empty (no slug trigger) |
| stock-reconciliation | 0 / 4 | 0 / 4 | Slug left empty (no slug trigger) |
| stock-restore | 0 / 3 | 0 / 3 | Slug left empty (no slug trigger) |
| stock-takes | 0 / 10 | 0 / 10 | Slug left empty (no slug trigger) |
| stock-transfers | 0 / 12 | 0 / 12 | Slug left empty (no slug trigger) |
| stock-writes | 0 / 8 | 0 / 8 | Slug left empty (no slug trigger) |
| store-features | 0 / 19 | 0 / 19 | Slug left empty (no slug trigger) |
| store | 0 / 11 | 0 / 11 | Slug left empty (no slug trigger) |
| sub-category | 0 / 10 | 0 / 10 | Slug left empty (no slug trigger) |
| support-threads | 0 / 6 | 0 / 6 | Slug left empty (no slug trigger) |
| tag | 0 / 21 | 0 / 21 | Slug left empty (no slug trigger) |
| tax-reprice | 0 / 6 | 0 / 6 | Slug left empty (no slug trigger) |
| user-account | 0 / 13 | 0 / 13 | Slug left empty (no slug trigger) |
| user-phone | 0 / 9 | 0 / 9 | Slug left empty (no slug trigger) |
| variant-migration | 0 / 8 | 0 / 8 | PostgreSQL migration spec |
| variant | 0 / 18 | 0 / 18 | Slug left empty (no slug trigger) |
| velocity | 0 / 8 | 0 / 8 | Slug left empty (no slug trigger) |
| wishlist | 0 / 5 | 0 / 5 | Slug left empty (no slug trigger) |
