# MySQL e2e baseline (Phase 12)

The e2e suite on MySQL 8.4 and MariaDB 10.11 (ADR-0018 rule 9). P12-D.2 ran it first, on 2026-12-26/27, with every
failure expected: they are the work of P12-D.3 to D.9. Each of those tasks re-runs it and updates this page, so the page
measures their progress. **Latest: Phase 12 wave 7** (2026-12-31, P12-D.9's branch d525208, merged as dev 7c3e5b0): the
whole suite runs on both, and CI runs it on both from now on (`e2e-mysql`, three shards each). MySQL 8.4: of 1,444
tests, 1,358 pass, 71 skip and 15 fail, all 15 in two specs whose `beforeAll` passed Jest's 60 s while the machine ran
two full PostgreSQL runs and the cPanel drill (graphql-hardening, partial-updates; alone 15/15). MariaDB 10.11: 1,373
pass, 71 skip, none fail. Drift 0 and the 39 guards installed on both. The 71 skips: the 54 PostgreSQL migration replays
(P12-D.9), 16 cases of `STATE_BACKEND=database`, 1 PostgreSQL-only JIT check.

## How it ran

Phase 12 wave 6 (P12-D.8's branch 4529f2f on dev 638ce63, merged as a3a89f8):

- `E2E_DB=mysql84 bash scripts/e2e/run.sh emma_p12d8_full_test 5`: the whole suite, 78 minutes (4,702 s) beside other
  lanes' runs: no drift, 39 guard triggers installed; cdn-purge and repeatable-jobs skip in database mode (9 tests).
- `E2E_DB=mariadb1011 bash scripts/e2e/run.sh emma_p12d8_m<n>_test 5 <specs>`, five runs over the 35 spec files
  P12-D.8 touched or named: no drift, 39 guards each time (see the MariaDB section).
- Counted as for wave 5: Jest's totals; per spec file the printed test tree, and for the 12 files whose `afterAll`
  fails (the migration replays) the failure headers against the tests the file declares.

Phase 12 wave 5 (dev 4c328a1):

- `E2E_DB=mysql84 bash scripts/e2e/run.sh emma_p12w5_my_test 11`: the whole suite, 245 minutes (14,714 s), beside the
  full PostgreSQL suite and the MariaDB run below (the log's Prisma P2028 timeouts and job leases running out show the
  load). Since P12-R.3 the whole MySQL suite runs with `STATE_BACKEND=database` and no Redis setting, and the
  `.database` reruns are gone; cdn-purge and repeatable-jobs skip in database mode. run.sh installed the 39 guard
  triggers; the drift check exited 1, an error before its report under that load (drift is exit 2); on the rerun
  below it reported no drift and the guards installed.
- `E2E_DB=mysql84 bash scripts/e2e/run.sh emma_p12w5_myrerun_test 11 /product-search.e2e-spec /imports.e2e-spec`:
  the two spec files that timed out, alone (7 minutes): no drift, guards installed; imports 14 / 0, product-search
  87 / 1.
- `E2E_DB=mariadb1011 bash scripts/e2e/run.sh emma_p12w5_maria_test 12` with the 64 spec files the three lanes touched
  or named: 123 minutes (7,371 s), no drift, 39 guards installed (see the MariaDB section).
- Counted as for P12-D.3: Jest's totals; per spec file the printed test tree, and for the 12 files whose `afterAll`
  fails (the migration replays) the failure headers against the tests the file declares.
- On the same tree PostgreSQL 16 with Redis passed 1,413 of 1,455 (3 skipped); its 39 failures, in 5 spec files, were
  timeouts once Docker Desktop's port forwarding had slowed to 38 ms a query, and those files pass alone (coupon-usage
  once run.sh reached PostgreSQL over the emma-e2e network).

P12-D.3:

- `E2E_DB=mysql84 bash scripts/e2e/run.sh emma_p12d3_full_test 5`: the whole suite, 84 minutes (5,041 s) on a machine
  shared with other lanes' suites. run.sh now installs the guard triggers before the drift check
  (`npm run guards:mysql` as root: 39 triggers; `E2E_GUARDS=none` leaves them out), and the drift check reported no
  drift and `guards: installed`. With P12-R.2 merged, the security state is in `StateEntry` too.
- The counts are Jest's summary. Per spec file they come from the test tree Jest prints; a file whose `afterAll` failed
  prints none (the 12 that replay PostgreSQL migrations), so there the failure headers are counted against the tests
  the file declares. Both add up to Jest's totals.
- MariaDB 10.11 ran P12-D.3's specs only (see the MariaDB section).

P12-D.2:

- `E2E_DB=mysql84 bash scripts/e2e/run.sh emma_p12d2_test 5 --json --outputFile=/dev/stdout`, then the same with
  `E2E_DB=mariadb1011`. The counts came from Jest's JSON report.
- Servers: `mysql:8.4` (8.4.13, binary log on) and `mariadb:10.11` (10.11.20) in `emma-e2e-mysql84` and
  `emma-e2e-mariadb1011`, `utf8mb4_bin` by default, commits flushed once a second. The runner reaches them over the
  `emma-e2e` Docker network.
- In the runner: the MySQL client (`npm run generate:mysql`), `prisma/mysql/migrations`, `npm run drift:mysql`
  (**no drift on either**; this setup took 2 minutes on MySQL, 5 on MariaDB with the first start of its container),
  then the suite with `STATE_BACKEND=database`: jobs in `BackgroundJob`/`JobSchedule`. Redis still holds the caches,
  rate limits and security state until P12-R.2/R.3.
- Other lanes ran e2e suites on the same machine, so durations are rough.

## Totals

| | P12-D.2 MySQL 8.4 | P12-D.2 MariaDB 10.11 | P12-D.3 MySQL 8.4 | Wave 5 MySQL 8.4 | Wave 6 MySQL 8.4 | Wave 7 MySQL 8.4 | Wave 7 MariaDB 10.11 |
|---|---|---|---|---|---|---|---|
| Spec files passing | 3 of 130 | 3 of 130 | 39 of 142 | 97 of 135 (2 more skipped) | 122 of 135 (2 more skipped) | 126 of 138 (10 more skipped) | 128 of 138 (10 more skipped) |
| Tests passing | 28 of 1,378 | 28 of 1,378 | 812 of 1,547 | 1,165 of 1,438 (16 skipped) | 1,368 of 1,439 (17 skipped) | 1,358 of 1,444 (71 skipped) | 1,373 of 1,444 (71 skipped) |
| Tests failing | 1,350 | 1,350 | 735 | 257 | 54 | 15 (load; 0 alone) | 0 |

The suite grew by 169 tests between the first two runs: P12-R.2's state specs (8 `.database` files re-running other
suites, 117 tests; shared-state 28; database-state 6), P12-D.3's database-guards (7) and trigger-work (6), and 5 guard
checks P12-D.3 moved into tests of their own (loyalty, proof-of-delivery, serial-units, split-shipments,
support-threads). It has 109 fewer at wave 5, mostly because P12-R.3 dropped the 8 `.database` reruns: the whole suite
now runs in database mode. Wave 6 has one more: database-session's MySQL twin of the session check (its JIT check
skips off PostgreSQL). Wave 7 has 5 more: P12-C.1's one-process spec.

## What still fails after wave 7

Nothing on MariaDB 10.11. On MySQL 8.4 the full run lost 15 tests to load in two specs, graphql-hardening (12) and
partial-updates (3), each at a `beforeAll` over Jest's 60 s; both pass alone (15/15). P12-D.9 skips the 54
PostgreSQL migration replays on a MySQL build (`describeOnPostgres`/`itOnPostgres` in
`test/helpers/postgres-only.helper.ts`), never on PostgreSQL: 38 in the 8 `*-migration` specs, 15 in
order-lifecycle (5), order-totals (5), partial-refunds (3) and price-history (2), and rbac's staff_roles backfill
(1). The 13 specs it changed pass whole on PostgreSQL, with Redis and in database mode (106/106 each).

## What failed after wave 6, by task

| Task | MySQL 8.4 tests | Where they stop |
|---|---|---|
| P12-D.9 | 54 | specs replaying PostgreSQL migrations |

**P12-D.9** (54): 38 in the 8 `*-migration` specs, 15 in order-lifecycle (5), order-totals (5), partial-refunds (3)
and price-history (2), all at `DROP SCHEMA ... CASCADE` in `test/helpers/migration.helper.ts`, and rbac's staff_roles
backfill (1, `ON CONFLICT`). As at P12-D.3 and wave 5.

Every test wave 5 gave to P12-D.8 (101) passes, and so do the 102 the load hid (product-search, imports). On MariaDB
10.11 P12-D.8's outbox fix recovers the 16 tests MariaDB alone lost.

## What failed after wave 5, by task

Counted as below for P12-D.3: each failing test once, under the first thing that failed in it.

| Task | MySQL 8.4 tests | Where they stop |
|---|---|---|
| P12-D.8 | 101 | reviews, a spec renaming a primary key, purchase-order receipts, the variant summary loader, tax, PostgreSQL SQL in specs, brands, delivery slots, staff roles, recently viewed, variant codes |
| P12-D.9 | 54 | specs replaying PostgreSQL migrations |
| Load | 102 | product-search (88) and imports (14): `beforeAll` over 60 s; alone 101 / 102, the last at P12-D.8's variant summary loader |

Of the 605 tests P12-D.3's run gave to P12-D.4, D.5, D.6, D.7 and R.3, only `variantByCode` (3) still fails, and its
`ILIKE` is outside the search port: P12-D.8's. P12-D.8's share grew from 76 to 101 because the stock and order fixes let
specs reach its SQL: purchasing gets to the variant cost lock (11), delivery-slots to the slot booking (4), and four
more specs to the variant summary loader (7 more tests).

**P12-D.8** (101):

- 27 reviews: `createReview` (23: reviews, review-coupon), through `refreshRating`'s `::numeric`
  (`src/review/review.repository.ts`), and the reviews loader's `= ANY(?)` (`src/products/loaders/reviews.loader.ts`,
  4: reviews, review-privacy, graphql-hardening).
- 18 delivery-rates: the spec renames each zone's primary key (see P12-D.3's list below).
- 11 purchasing: `receivePurchaseOrder` and `setVariantCost` lock the variants with `= ANY(?::text[])`
  (`src/purchasing/cost/variant-cost.service.ts`).
- 10 the variant summary loader's `::int` (`src/products/loaders/variant-summary.loader.ts`): `inStock`, `totalStock`
  and the price range in catalogue (3), cdn-caching (2), stock-ledger (2), fulfilment-locations, low-stock-digest and
  sku-checkout (1 each); product-search's `inStock` case too, which the load hid (seen alone).
- 10 `createTax` (tax-reprice 6, price-history 3, money-api 1): the reprice in `src/tax/tax.repository.ts` and
  `src/products/products.repository.ts` (`::numeric`, `now()`, `UPDATE ... FROM ... RETURNING`) and
  `insertRepricedChanges` (`gen_random_uuid()`).
- 6 PostgreSQL SQL in specs: database-session, db-indexes (4), catalogue-delete-guards.
- 5 brands: `createBrand` (brand-names 3, content 1) and `updateBrand` (product-search-text 1), the name check in
  `src/brand/brand.repository.ts`.
- 4 delivery-slots: `DeliverySlotsRepository.book` (`gen_random_uuid()::text`, `ON CONFLICT ("slotId", "date")`).
- 4 rbac: `createStaffRole` and `updateStaffRole`, the name check in `src/users/staff/staff.repository.ts`.
- 3 recently-viewed: `recordProductView` answers 500 (probably `RecentlyViewedRepository.prune`: a `DELETE` whose
  `NOT IN` subquery reads the same table with a `LIMIT`).
- 3 variant: `variantByCode` (`ILIKE` in `src/variant/variant.repository.ts`).

**P12-D.9** (54): 38 in the 8 `*-migration` specs, 15 in order-lifecycle (5), order-totals (5), partial-refunds (3)
and price-history (2), all at `DROP SCHEMA ... CASCADE` in `test/helpers/migration.helper.ts`, and rbac's staff_roles
backfill (1). As at P12-D.3.

**MariaDB 10.11** fails 16 more (see its section): P12-D.8's outbox relay.

## What failed after P12-D.3, by task

P12-D.2's run stopped 1,300 of its 1,350 failing tests at an empty slug: on PostgreSQL a trigger fills it, on MySQL
nothing did. With P12-D.3 the suites get past `seedMinimal` and reach what they test, so the failures now show the raw
SQL of the lanes still to come.

Each failing test of the P12-D.3 run is counted once, under the first thing that failed in it: the raw statement its
error names (the file in its stack), else the operation in its GraphQL error (the lane of that operation's resolver;
`createProduct`, `createVariant`, `restockVariant` and `inspectReturn` count for D.4, since they fail in the stock
ledger), else the operation the server logged failing in that spec file. A test can hide a second cause behind the
first.

| Task | MySQL 8.4 tests | Where they stop |
|---|---|---|
| P12-D.5 | 268 | order placement (`FOR NO KEY UPDATE`), refunds, loyalty, cash on delivery, rider steps |
| P12-D.4 | 157 | `createStockLocation` in six `beforeAll`s, opening stock, restock, stock-takes, adjustments |
| P12-D.6 | 104 | product search: lists, facets, suggestions, codes, collections, homepage |
| P12-D.8 | 76 | reviews, a spec renaming a primary key, tax, PostgreSQL SQL in specs, brands, staff roles, loaders |
| P12-D.9 | 54 | specs replaying PostgreSQL migrations |
| P12-R.3 | 48 | BullMQ-only specs, jobs and state left between spec files, step-ups cleared in Redis, purge events |
| P12-D.7 | 28 | analytics rollups, import validation |

**P12-D.5** (268):

- 197 order placement. `createOrder` answers 500 (73 tests, and 30 more that needed its order), `createGuestOrder`
  likewise (22 and 6), and specs placing orders through `OrdersService` fail on `FOR NO KEY UPDATE` in `lockCart`
  (`src/order/order.repository.ts`, 44: analytics-cost-snapshot, coupon-usage, delivery-slots, order-expiry,
  price-lists, the promotion specs, stock-ledger, stock-reconciliation, store); 22 more stop right after a placement.
- 24 refunds and cancellations: `refundOrder` (9), `refundReturn` (3), `settleRefund` (1), `cancelOrder` and
  `adminCancelOrder` (6), the refund and dispute webhooks and `processPendingRefund` (5).
- 16 loyalty: `adjustLoyaltyPoints` (6) and the account's `INSERT ... ON CONFLICT ("userId") DO NOTHING`
  (`src/loyalty/loyalty-ledger.service.ts`, 10: account-closure, customer-messages, loyalty).
- 15 cash on delivery: `recordCodPayment` (14), `codCashReport` (1).
- 15 rider steps: `startMyDelivery` (11), `updateShipmentStatus` (4).
- 1 `myReferrals`.

**P12-D.4** (157):

- 88 `createStockLocation` in the `beforeAll` of counter-returns, counter-sale, fulfilment-locations, purchasing,
  serial-units and stock-transfers, so nothing else in them runs (P12-D.2's probe: `regexp_replace(..., 'g')` and
  `btrim` in `src/inventory/locations/stock-locations.repository.ts`).
- 27 opening stock: `createProduct` and `createVariant` with stock reach `StockLedgerService.receiveOpening`, whose
  `ensureLevel` is `INSERT ... ON CONFLICT ("variantId", "locationId") DO NOTHING`
  (`src/inventory/stock-ledger.repository.ts`; content, low-stock-digest, product-status, sku-checkout, variant).
- 21 restock: `restockVariant` (17: lots, stock-ledger), `inspectReturn` (4: returns).
- 10 stock-takes: `openStockTake` (9) and the lines' `= ANY(?::text[])` (1).
- 7 `adjustVariantStock` (stock-adjustments, stock-writes).
- 4 the serial units' `::int` (`src/inventory/serials/serial-units.service.ts`), reached through pickup and tracking
  (pickup-points, shipment-tracking).

**P12-D.6** (104): `products` (78: product-search, catalogue, catalogue-visibility, cdn-caching, graphql-hardening,
product-status), `adminProducts` (10), `searchSuggestions` (5), `productFacets` (4), `variantByCode` (3), and
content's collection products (3) and homepage (1).

**P12-D.8** (76):

- 26 reviews: `createReview` (23: reviews, review-coupon) and the reviews loader's `= ANY(?)`
  (`src/products/loaders/reviews.loader.ts`, 3: reviews, review-privacy).
- 18 delivery-rates: the spec renames each zone's primary key (`prisma.shippingZone.update({ data: { id } })`), and
  MySQL refuses: its foreign keys are `ON UPDATE RESTRICT`, so the CHECK constraints on foreign key columns can stay
  (`prisma/mysql/schema.prisma`). The spec should create the zones with their ids.
- 10 `createTax` (money-api, price-history, tax-reprice).
- 6 PostgreSQL SQL in specs: database-session (`current_setting`), db-indexes (`generate_series` in its fixture,
  then `pg_indexes`), catalogue-delete-guards (`pg_constraint`).
- 4 `createBrand` (brand-names, content), 4 `createStaffRole`/`updateStaffRole` (rbac), 4 `recordProductView`
  (recently-viewed, store-features).
- 3 the variant summary loader's `::int` (`src/products/loaders/variant-summary.loader.ts`: catalogue, cdn-caching).
- 1 `closeCustomerAccount` answers `CONFLICT` (account-closure).

**P12-D.9** (54): 53 tests replay PostgreSQL migrations in a scratch schema (`DROP SCHEMA ... CASCADE` in
`test/helpers/migration.helper.ts`): the 8 `*-migration` specs and parts of order-lifecycle, order-totals,
partial-refunds and price-history. One more in rbac replays the staff_roles backfill (`ON CONFLICT ("userId",
"storeId")`). Skip them on MySQL.

**P12-R.3** (48):

- 18 BullMQ-only: failed-jobs, notifications-queue, observability, outbox, payment-webhook, repeatable-jobs and
  scheduler look up BullMQ queues (`getQueueToken`), which database mode does not register.
- 12 left between spec files. On MySQL the whole suite runs with `STATE_BACKEND=database`, and `resetDb` keeps
  `BackgroundJob`, `JobSchedule` and `StateEntry`. database-jobs (8) waits in vain for the worker to go idle while
  notification jobs queued by earlier files wait (22 at the end of the run); notifications-queue (1) sends one of
  them; sign-in-lockout.database (3) meets the counters sign-in-lockout left minutes before for the same emails and
  addresses.
- 11 step-ups cleared in Redis directly: account-closure, imports, loyalty, partial-refunds, payment-settings,
  price-lists, promotion-bxgy-tiers, promotion-flash-sales, promotion-free-shipping, promotions and store-features
  expire step-ups with `redis.keys('mfa:step-up:*')` and `del`. In database mode they are `StateEntry` rows, so the
  expected refusal never comes (payment-settings loses 2 more tests to the config its step-up test then stores).
  `stateProbe(app).deletePrefix('mfa:step-up:')`, as mfa and cod-risk use it, works with either backend.
- 7 no catalogue purge events: MySQL has no catalogue purge triggers, so cdn-purge (6) and content's content-page
  test (1) see no `catalogue.changed.v1`. R.3 turns CDN purges off in database mode.

**P12-D.7** (28): 19 the analytics rollup's `::date` (`src/analytics/rollup/analytics-rollup.repository.ts`:
analytics-reports, analytics-revenue); 9 imports, whose validation jobs stay VALIDATING (P12-D.2's probe:
`= ANY(?::text[])` in `src/imports/import-facts.repository.ts`), and the export test after them.

## P12-D.3's specs on MySQL 8.4 and MariaDB 10.11

- **Pass**: category, sub-category and tag (slugs made by the application, through the API), trigger-work (slugs
  under concurrency, invoice and credit note numbers, the phone rule), user-phone, database-guards, payment-ledger,
  notification-preferences, support-threads, owner-bootstrap, related-products.
- **Stop at another task's SQL**: content 14 / 7 (four of its six slug and redirect tests pass; the other two stop at
  a product created with stock, D.4, and at `createBrand`, D.8; the rest is collection search D.6 and purge events
  R.3), product-status 1 / 5 (search D.6, opening stock D.4), catalogue-visibility 24 / 7 (search D.6), price-history
  8 / 5 (its append-only test passes; `createTax` D.8, migration tests D.9), cod-risk 15 / 11 (the phone rule passes;
  `createOrder` D.5), counter-sale 0 / 16, counter-returns 0 / 5, purchasing 0 / 20 and serial-units 0 / 21
  (`createStockLocation` D.4), cod-cash 2 / 10 (`recordCodPayment` D.5: its immutability test needs remittances),
  loyalty 0 / 14 (its append-only test needs the ledger rows the D.5 flows write), proof-of-delivery 0 / 6
  (`startMyDelivery` D.5), split-shipments 0 / 12 (`createOrder` D.5).
- **MariaDB 10.11**: the same, spec for spec (below).

## Guard triggers (P12-D.3)

- `prisma/mysql/guards.sql` holds MySQL's twins of the PostgreSQL triggers that refuse writes (append-only ledgers,
  payment rows never deleted, remit once, shipment and return quantity caps, the return customer rule, the banner
  link CHECK). `npm run guards:mysql` installs them all or none. A host may refuse triggers: the `e2e` user on MySQL
  8.4 (binary log on, no `SUPER`, `log_bin_trust_function_creators` off) gets error 1419, and the installer exits 3
  with nothing changed. MariaDB 10.11 lets the `e2e` user create them. run.sh installs them as root.
- `test/global-setup.ts` reads which guards the test database holds (`E2E_DATABASE_GUARDS`: installed or missing; a
  partial set stops the run), and `itWhereGuarded` runs a guard check only where they are installed, so
  `E2E_GUARDS=none` runs the suite as a host without triggers would: the checks skip, nothing else changes.
- Resetting tables: every guard but the banner link CHECK stands down in a session with `foreign_key_checks = 0`,
  as PostgreSQL's `TRUNCATE` fires no delete trigger. `emptyTables` already deletes in one transaction with foreign key
  checks off, so it passes the delete-refusing guards without `TRUNCATE` (1.7 s per table). The application never
  turns foreign key checks off, and a session that does can already break every foreign key.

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
| counter-returns | `"createdAt" - interval '2 days'` | done: P12-D.5 passes the dates from the test | - |
| database-session | `current_setting('jit')` | PostgreSQL-only (checks JIT is off); a MySQL twin would check the session settings | D.8 |
| db-indexes | `pg_indexes`, `EXPLAIN` plans (10 statements); its fixture inserts 200 products with `generate_series` and no slug | PostgreSQL-only; a MySQL twin would read `information_schema.STATISTICS` and give its products slugs | D.8 |
| delivery-rates | `prisma.shippingZone.update({ data: { id } })` renames a primary key | refused: MySQL foreign keys are `ON UPDATE RESTRICT`; create the zones with their ids | D.8 |
| loyalty | `UPDATE`/`DELETE` on LoyaltyTransaction expecting the append-only trigger | passes where the guards are installed (`itWhereGuarded`) since P12-D.5 | - |
| payment-webhook | `TRUNCATE "WebhookEvent"` | runs (no foreign key refers to it) | - |
| price-history | `UPDATE`/`DELETE` on PriceChange expecting the append-only trigger | passes where the guards are installed | - |
| rbac | the staff_roles migration's backfill, twice | PostgreSQL-only (tests that migration) | D.9 skip |
| serial-units | `UPDATE` on SerialUnitEvent expecting the append-only trigger | passes where the guards are installed since P12-D.4 | - |
| stock-adjustments, stock-reconciliation | `UPDATE "StockLevel"` to plant a mismatch | runs | - |
| stock-ledger, stock-writes | `UPDATE "StockLevel"` expecting a CHECK refusal named in the message | runs: MySQL names the constraint too | - |
| store | `INSERT INTO "Store"` expecting a refusal | runs | - |
| account-closure, imports, loyalty, partial-refunds, payment-settings, price-lists, promotion-bxgy-tiers, promotion-flash-sales, promotion-free-shipping, promotions, store-features | `redis.keys('mfa:step-up:*')` and `del` to expire step-ups | done: P12-R.3 uses `stateProbe(app).deletePrefix('mfa:step-up:')`, which works with either backend | - |

Fixtures written with Prisma in specs and helpers go through `test/helpers/catalogue.helper.ts` (`insertProduct`,
`insertBrand`, ...), which fills slugs on MySQL as the application does; a fixture that inserts catalogue rows with raw
SQL must give them slugs itself.

## Notes on the harness

- **Resetting tables.** `resetDb` empties the ledgers with one `TRUNCATE` on PostgreSQL (it fires no delete trigger).
  On MySQL `TRUNCATE` is DDL and took 1.7 s per table on MySQL 8.4 in Docker (20 s for the stock tables alone), so the
  MySQL path deletes the rows in one transaction with foreign key checks off, which the guard triggers let through.
  It keeps `BackgroundJob`, `JobSchedule` and `StateEntry`, which leak between spec files in database mode (R.3).
- **Speed.** Prisma takes more round trips per write on MySQL than on PostgreSQL: no `RETURNING`, so a create is
  `BEGIN`, insert, select, `COMMIT`, and the mariadb driver prepares every statement anew (the adapter sets
  `prepareCacheLength` to 0). Through the published port a round trip costs about 3 ms, on the `emma-e2e` network
  0.4 ms, hence the network. The containers also flush commits once a second instead of fsyncing each
  (`innodb_flush_log_at_trx_commit=2`, `sync_binlog=0`): the data is throwaway and fsync is slow on Docker's disk.
- **Durations.** P12-D.2: failing spec files took about 15-30 s each on MySQL 8.4 (PostgreSQL: 10-80 s, passing).
  P12-D.3's full run took 84 minutes with other lanes' suites on the same machine; the slowest files were imports
  (227 s, polling for import jobs that never finish) and serial-units (183 s, the first file of the run). P12-D.9
  should measure both databases in CI before choosing shards.
- **Containers.** run.sh creates `emma-e2e-mysql84` (port 3307) and `emma-e2e-mariadb1011` (port 3308) when missing,
  with the throwaway credentials `e2e`/`e2e`, and gives the `e2e` user rights on the `_test` database only, as a shared
  host would (no `SUPER`, no other database).
- **Drift.** `npm run drift:mysql` checks what Prisma compares (its diff from the database to
  `prisma/mysql/schema.prisma` may only drop the emulated indexes and generated columns) and what it cannot see: CHECK
  constraint names, collations, index kinds, generated columns and the 4,096 `TransactionLock` rows, against
  `prisma/mysql/emulation.json`. It also reports the guard triggers: installed, not installed (a host may refuse
  them), or a partial or changed set, which is drift.

## MariaDB 10.11 (wave 6: P12-D.8's specs)

`E2E_DB=mariadb1011 bash scripts/e2e/run.sh emma_p12d8_m<n>_test 5 <specs>` in five runs (m1 to m5, 2026-12-30/31)
over the 35 spec files P12-D.8 touched or named: no drift and 39 guards installed each time. **453 of 461 tests
passed, 2 skipped, 6 failed**, every failure a P12-D.9 migration replay, as on MySQL 8.4. In m1 price-history's
`beforeAll` ran out of time under load; alone (m2) and after delivery-rates (m5) it stops only at the replays.
P12-D.8's outbox fix (the relay reads the rows it locked through the client, so `payload` arrives as JSON) recovers
the 16 tests wave 5 lost on MariaDB alone: guest-checkout 6, proof-of-delivery 5, shipment-tracking 3, pickup-points
1 and partial-refunds 1.

P12-C.1's 13 spec files (one-process, scheduler, no-redis, observability, rest-routes, outbox, database-jobs,
repeatable-jobs, failed-jobs, notifications-queue, imports, database-state, cdn-purge) ran on MariaDB before that fix:
63 pass, 14 skipped, 6 fail, all at the outbox payload (one-process's low-stock case among them: the consumer got an
undefined `variantId` and completed without storing the alert). The merged tree's whole MariaDB run is P12-D.9's.

| Spec | MariaDB 10.11 pass / fail | MySQL 8.4 pass / fail | What fails |
|---|---|---|---|
| brand-names | 3 / 0 | 3 / 0 |  |
| catalogue | 9 / 0 | 9 / 0 |  |
| catalogue-delete-guards | 6 / 0 | 6 / 0 |  |
| cdn-caching | 15 / 0 (1 skipped) | 15 / 0 (1 skipped) |  |
| content | 21 / 0 | 21 / 0 |  |
| database-session | 1 / 0 (1 skipped) | 1 / 0 (1 skipped) |  |
| db-indexes | 4 / 0 | 4 / 0 |  |
| delivery-rates | 18 / 0 | 18 / 0 |  |
| delivery-slots | 9 / 0 | 9 / 0 |  |
| fulfilment-locations | 14 / 0 | 14 / 0 |  |
| graphql-hardening | 12 / 0 | 12 / 0 |  |
| guest-checkout | 23 / 0 | 23 / 0 |  |
| imports | 14 / 0 | 14 / 0 |  |
| low-stock-digest | 8 / 0 | 8 / 0 |  |
| money-api | 11 / 0 | 11 / 0 |  |
| notifications-queue | 4 / 0 | 4 / 0 |  |
| outbox | 5 / 0 | 5 / 0 |  |
| partial-refunds | 12 / 3 | 12 / 3 | D.9 3: migration replays |
| pickup-points | 3 / 0 | 3 / 0 |  |
| price-history | 11 / 2 | 11 / 2 | D.9 2: migration replays |
| product-search | 88 / 0 | 88 / 0 |  |
| product-search-text | 6 / 0 | 6 / 0 |  |
| proof-of-delivery | 6 / 0 | 6 / 0 |  |
| purchasing | 20 / 0 | 20 / 0 |  |
| rbac | 16 / 1 | 16 / 1 | D.9 1: migration backfill |
| recently-viewed | 5 / 0 | 5 / 0 |  |
| review-coupon | 14 / 0 | 14 / 0 |  |
| review-privacy | 5 / 0 | 5 / 0 |  |
| reviews | 20 / 0 | 20 / 0 |  |
| shipment-tracking | 3 / 0 | 3 / 0 |  |
| sku-checkout | 8 / 0 | 8 / 0 |  |
| stock-ledger | 16 / 0 | 16 / 0 |  |
| store-features | 19 / 0 | 19 / 0 |  |
| tax-reprice | 6 / 0 | 6 / 0 |  |
| variant | 18 / 0 | 18 / 0 |  |

## MariaDB 10.11 (wave 5 lanes' specs)

`E2E_DB=mariadb1011 bash scripts/e2e/run.sh emma_p12w5_maria_test 12` with the 64 spec files P12-D.4, D.5 and D.7
touched or named (123 minutes, beside the two full suites): no drift, 39 guards installed. **644 of 693 tests passed,
49 failed**, per spec file as on MySQL 8.4 except 16 tests MariaDB alone loses to P12-D.8's outbox relay. MariaDB
returns a JSON column read through `$queryRaw` as a string, so the relay publishes the event `payload` as text; the
notification jobs then read `orderId` or `refundId` as undefined, fail their Prisma lookups and retry, and the specs
waiting for the SMS or email time out (proof-of-delivery's fifth failure needs the proof an earlier case could not
record).

| Spec | MariaDB 10.11 pass / fail | MySQL 8.4 pass / fail | What fails |
|---|---|---|---|
| content | 20 / 1 | 20 / 1 | D.8: createBrand |
| fulfilment-locations | 13 / 1 | 13 / 1 | D.8: variant summary loader |
| guest-checkout | 17 / 6 | 23 / 0 | D.8: outbox payload (MariaDB) |
| imports | 14 / 0 | 0 / 14 | MySQL: `beforeAll` over 60 s (load); alone 14 / 0 |
| low-stock-digest | 7 / 1 | 7 / 1 | D.8: variant summary loader |
| order-lifecycle | 9 / 5 | 9 / 5 | D.9: migration replays |
| order-totals | 4 / 5 | 4 / 5 | D.9: migration replays |
| partial-refunds | 11 / 4 | 12 / 3 | D.9 3: migration replays; D.8 1: outbox payload (MariaDB) |
| pickup-points | 2 / 1 | 3 / 0 | D.8: outbox payload (MariaDB) |
| proof-of-delivery | 1 / 5 | 6 / 0 | D.8: outbox payload (MariaDB) |
| purchasing | 9 / 11 | 9 / 11 | D.8: variant cost lock (`= ANY`) |
| shipment-tracking | 0 / 3 | 3 / 0 | D.8: outbox payload (MariaDB) |
| sku-checkout | 7 / 1 | 7 / 1 | D.8: variant summary loader |
| stock-ledger | 14 / 2 | 14 / 2 | D.8: variant summary loader |
| variant | 15 / 3 | 15 / 3 | D.8: variantByCode |

The other 49 files pass on both.

## MariaDB 10.11 (P12-D.3's specs)

`E2E_DB=mariadb1011 bash scripts/e2e/run.sh emma_p12d3_test 5` with 26 filters: the specs for slugs and redirects,
receipts, the phone rule, the ledgers and the guards (18 minutes). run.sh installed the 39 guard triggers (on MariaDB
the `e2e` user may create them too) and the drift check found none. **183 of 338 tests passed, 155 failed, per spec
file exactly as on MySQL 8.4 and for the same causes.**

| Spec | MariaDB 10.11 pass / fail | MySQL 8.4 pass / fail |
|---|---|---|
| brand-names | 0 / 3 | 0 / 3 |
| catalogue-visibility | 24 / 7 | 24 / 7 |
| category | 14 / 0 | 14 / 0 |
| cod-cash | 2 / 10 | 2 / 10 |
| cod-risk | 15 / 11 | 15 / 11 |
| content | 14 / 7 | 14 / 7 |
| counter-returns | 0 / 5 | 0 / 5 |
| counter-sale | 0 / 16 | 0 / 16 |
| database-guards | 7 / 0 | 7 / 0 |
| graphql-hardening | 11 / 1 | 11 / 1 |
| loyalty | 0 / 14 | 0 / 14 |
| notification-preferences | 7 / 0 | 7 / 0 |
| payment-ledger | 8 / 0 | 8 / 0 |
| price-history | 8 / 5 | 8 / 5 |
| product-status | 1 / 5 | 1 / 5 |
| proof-of-delivery | 0 / 6 | 0 / 6 |
| purchasing | 0 / 20 | 0 / 20 |
| serial-units | 0 / 21 | 0 / 21 |
| split-shipments | 0 / 12 | 0 / 12 |
| sub-category | 10 / 0 | 10 / 0 |
| support-threads | 7 / 0 | 7 / 0 |
| tag | 21 / 0 | 21 / 0 |
| trigger-work | 6 / 0 | 6 / 0 |
| user-account | 13 / 0 | 13 / 0 |
| user-phone | 9 / 0 | 9 / 0 |
| variant | 6 / 12 | 6 / 12 |

## Per spec file (MySQL 8.4)

P12-D.2's numbers were the same on both databases. "What fails now" names, for the wave 6 run, the task, its tests
and the first causes (wave 5's causes are in "What failed after wave 5").

| Spec | P12-D.2 pass / fail | P12-D.3 pass / fail | Wave 5 pass / fail | Wave 6 pass / fail | What fails now |
|---|---|---|---|---|---|
| account-basics | 0 / 6 | 6 / 0 | 6 / 0 | 6 / 0 |  |
| account-closure | 0 / 12 | 4 / 8 | 12 / 0 | 12 / 0 |  |
| address | 15 / 0 | 15 / 0 | 15 / 0 | 15 / 0 |  |
| analytics-cost-snapshot | 0 / 3 | 0 / 3 | 3 / 0 | 3 / 0 |  |
| analytics-reports | 0 / 15 | 0 / 15 | 17 / 0 | 17 / 0 |  |
| analytics-revenue | 0 / 4 | 0 / 4 | 4 / 0 | 4 / 0 |  |
| audit-log | 0 / 10 | 9 / 1 | 10 / 0 | 10 / 0 |  |
| auth | 0 / 31 | 31 / 0 | 31 / 0 | 31 / 0 |  |
| auth.database | (new) | 31 / 0 | - | - | removed (R.3: the whole suite runs in database mode) |
| brand-names | 0 / 3 | 0 / 3 | 0 / 3 | 3 / 0 |  |
| cart | 0 / 10 | 10 / 0 | 10 / 0 | 10 / 0 |  |
| catalogue | 0 / 9 | 5 / 4 | 6 / 3 | 9 / 0 |  |
| catalogue-delete-guards | 0 / 6 | 5 / 1 | 5 / 1 | 6 / 0 |  |
| catalogue-visibility | 0 / 31 | 24 / 7 | 31 / 0 | 31 / 0 |  |
| category | 1 / 13 | 14 / 0 | 14 / 0 | 14 / 0 |  |
| cdn-caching | 0 / 15 | 12 / 3 | 13 / 2 (1 skipped) | 15 / 0 (1 skipped) |  |
| cdn-purge | 0 / 7 | 1 / 6 | - | - | skipped: CDN purges are off in database mode (R.3) |
| checkout-pricing | 0 / 6 | 2 / 4 | 6 / 0 | 6 / 0 |  |
| checkout-quote | 0 / 18 | 4 / 14 | 18 / 0 | 18 / 0 |  |
| cod-cash | 0 / 12 | 2 / 10 | 12 / 0 | 12 / 0 |  |
| cod-risk | 0 / 26 | 15 / 11 | 26 / 0 | 26 / 0 |  |
| cod-risk.database | (new) | 15 / 11 | - | - | removed (R.3) |
| content | 0 / 21 | 14 / 7 | 20 / 1 | 21 / 0 |  |
| content-seo-migration | 0 / 3 | 0 / 3 | 0 / 3 | 0 / 3 | D.9 3: PostgreSQL migration tests |
| counter-returns | 0 / 5 | 0 / 5 | 5 / 0 | 5 / 0 |  |
| counter-sale | 0 / 16 | 0 / 16 | 16 / 0 | 16 / 0 |  |
| coupon-usage | 0 / 3 | 0 / 3 | 4 / 0 | 4 / 0 |  |
| customer-messages | 0 / 10 | 8 / 2 | 10 / 0 | 10 / 0 |  |
| database-guards | (new) | 7 / 0 | 7 / 0 | 7 / 0 |  |
| database-jobs | 0 / 8 | 0 / 8 | 8 / 0 | 8 / 0 |  |
| database-session | 0 / 1 | 0 / 1 | 0 / 1 | 1 / 0 (1 skipped) |  |
| database-state | (new) | 6 / 0 | 6 / 0 | 6 / 0 |  |
| db-indexes | 0 / 4 | 0 / 4 | 0 / 4 | 4 / 0 |  |
| delivery-rates | 0 / 18 | 0 / 18 | 0 / 18 | 18 / 0 |  |
| delivery-slots | 0 / 9 | 3 / 6 | 5 / 4 | 9 / 0 |  |
| delivery-zones-migration | 0 / 3 | 0 / 3 | 0 / 3 | 0 / 3 | D.9 3: PostgreSQL migration tests |
| dev-providers | 0 / 3 | 3 / 0 | 3 / 0 (1 skipped) | 3 / 0 (1 skipped) |  |
| disputes | 0 / 9 | 6 / 3 | 9 / 0 | 9 / 0 |  |
| email-verification | 0 / 15 | 15 / 0 | 15 / 0 | 15 / 0 |  |
| failed-jobs | 0 / 5 | 3 / 2 | 5 / 0 | 5 / 0 |  |
| fulfilment-locations | 0 / 14 | 0 / 14 | 13 / 1 | 14 / 0 |  |
| ghana-address | 0 / 20 | 20 / 0 | 20 / 0 | 20 / 0 |  |
| graphql-hardening | 0 / 12 | 11 / 1 | 11 / 1 | 12 / 0 |  |
| guest-checkout | 0 / 23 | 8 / 15 | 23 / 0 | 23 / 0 |  |
| guest-checkout.database | (new) | 8 / 15 | - | - | removed (R.3) |
| imports | 0 / 14 | 4 / 10 | 0 / 14 | 14 / 0 |  |
| in-app-feed | 0 / 5 | 5 / 0 | 5 / 0 | 5 / 0 |  |
| lots | 0 / 15 | 0 / 15 | 15 / 0 | 15 / 0 |  |
| low-stock-digest | 0 / 8 | 0 / 8 | 7 / 1 | 8 / 0 |  |
| loyalty | 0 / 13 | 0 / 14 | 14 / 0 | 14 / 0 |  |
| mfa | 0 / 18 | 18 / 0 | 18 / 0 | 18 / 0 |  |
| mfa.database | (new) | 18 / 0 | - | - | removed (R.3) |
| money-api | 0 / 11 | 10 / 1 | 10 / 1 | 11 / 0 |  |
| no-redis | (new) | (new) | 5 / 0 | 5 / 0 |  |
| notification-preferences | 0 / 7 | 7 / 0 | 7 / 0 | 7 / 0 |  |
| notifications-queue | 0 / 4 | 1 / 3 | 4 / 0 | 4 / 0 |  |
| observability | 2 / 1 | 2 / 1 | 3 / 0 | 3 / 0 |  |
| order | 0 / 20 | 4 / 16 | 20 / 0 | 20 / 0 |  |
| order-expiry | 0 / 4 | 0 / 4 | 4 / 0 | 4 / 0 |  |
| order-lifecycle | 0 / 14 | 0 / 14 | 9 / 5 | 9 / 5 | D.9 5: PostgreSQL migration tests |
| order-list | 0 / 5 | 5 / 0 | 5 / 0 | 5 / 0 |  |
| order-search | 0 / 18 | 18 / 0 | 18 / 0 | 18 / 0 |  |
| order-status | 0 / 5 | 1 / 4 | 5 / 0 | 5 / 0 |  |
| order-totals | 0 / 9 | 0 / 9 | 4 / 5 | 4 / 5 | D.9 5: PostgreSQL migration tests |
| outbox | 1 / 4 | 1 / 4 | 5 / 0 | 5 / 0 |  |
| owner-bootstrap | 3 / 0 | 3 / 0 | 3 / 0 | 3 / 0 |  |
| partial-refunds | 0 / 15 | 0 / 15 | 12 / 3 | 12 / 3 | D.9 3: PostgreSQL migration tests |
| partial-updates | 0 / 3 | 3 / 0 | 3 / 0 | 3 / 0 |  |
| payment-channel-migration | 0 / 2 | 0 / 2 | 0 / 2 | 0 / 2 | D.9 2: PostgreSQL migration tests |
| payment-cod | 0 / 11 | 7 / 4 | 11 / 0 | 11 / 0 |  |
| payment-initiate | 0 / 13 | 13 / 0 | 13 / 0 | 13 / 0 |  |
| payment-ledger | 0 / 8 | 8 / 0 | 8 / 0 | 8 / 0 |  |
| payment-reconciliation | 0 / 5 | 5 / 0 | 5 / 0 | 5 / 0 |  |
| payment-return | 0 / 11 | 4 / 7 | 11 / 0 | 11 / 0 |  |
| payment-settings | 0 / 13 | 10 / 3 | 13 / 0 | 13 / 0 |  |
| payment-verify | 0 / 13 | 12 / 1 | 13 / 0 | 13 / 0 |  |
| payment-webhook | 0 / 8 | 5 / 3 | 8 / 0 | 8 / 0 |  |
| pickup-points | 0 / 3 | 2 / 1 | 3 / 0 | 3 / 0 |  |
| pickup-points-migration | 0 / 3 | 0 / 3 | 0 / 3 | 0 / 3 | D.9 3: PostgreSQL migration tests |
| price-history | 0 / 13 | 8 / 5 | 8 / 5 | 11 / 2 | D.9 2: PostgreSQL migration tests |
| price-lists | 0 / 24 | 21 / 3 | 24 / 0 | 24 / 0 |  |
| product-questions | 0 / 8 | 8 / 0 | 8 / 0 | 8 / 0 |  |
| product-search | 0 / 88 | 7 / 81 | 0 / 88 | 88 / 0 |  |
| product-search-text | (new) | (new) | 5 / 1 | 6 / 0 |  |
| product-status | 0 / 6 | 1 / 5 | 6 / 0 | 6 / 0 |  |
| product-types | 0 / 10 | 10 / 0 | 10 / 0 | 10 / 0 |  |
| promotion-bxgy-tiers | 0 / 12 | 7 / 5 | 12 / 0 | 12 / 0 |  |
| promotion-flash-sales | 0 / 7 | 2 / 5 | 7 / 0 | 7 / 0 |  |
| promotion-free-shipping | 0 / 8 | 5 / 3 | 8 / 0 | 8 / 0 |  |
| promotion-limits | 0 / 7 | 3 / 4 | 7 / 0 | 7 / 0 |  |
| promotion-stacking | 0 / 3 | 1 / 2 | 3 / 0 | 3 / 0 |  |
| promotions | 0 / 12 | 11 / 1 | 12 / 0 | 12 / 0 |  |
| promotions-migration | 0 / 7 | 0 / 7 | 0 / 7 | 0 / 7 | D.9 7: PostgreSQL migration tests |
| proof-of-delivery | 0 / 5 | 0 / 6 | 6 / 0 | 6 / 0 |  |
| proof-of-delivery.database | (new) | 0 / 6 | - | - | removed (R.3) |
| purchasing | 0 / 20 | 0 / 20 | 9 / 11 | 20 / 0 |  |
| rate-limits | (new) | (new) | 3 / 0 | 3 / 0 |  |
| rbac | 0 / 17 | 12 / 5 | 12 / 5 | 16 / 1 | D.9 1: PostgreSQL migration backfill |
| recently-viewed | 0 / 5 | 2 / 3 | 2 / 3 | 5 / 0 |  |
| redis-throttler | 6 / 0 | 6 / 0 | - | - | replaced by rate-limits (R.3) |
| referrals | 0 / 8 | 2 / 6 | 8 / 0 | 8 / 0 |  |
| refund-visibility | 0 / 9 | 5 / 4 | 9 / 0 | 9 / 0 |  |
| refunds | 0 / 13 | 7 / 6 | 13 / 0 | 13 / 0 |  |
| related-products | 0 / 5 | 5 / 0 | 5 / 0 | 5 / 0 |  |
| repeatable-jobs | 0 / 1 | 0 / 1 | - | - | skipped: BullMQ job schedulers only (R.3) |
| rest-routes | 0 / 13 | 13 / 0 | 13 / 0 | 13 / 0 |  |
| returns | 0 / 13 | 8 / 5 | 13 / 0 | 13 / 0 |  |
| returns-migration | 0 / 3 | 0 / 3 | 0 / 3 | 0 / 3 | D.9 3: PostgreSQL migration tests |
| review-coupon | 0 / 14 | 8 / 6 | 8 / 6 | 14 / 0 |  |
| review-privacy | 0 / 5 | 4 / 1 | 4 / 1 | 5 / 0 |  |
| reviews | 0 / 20 | 1 / 19 | 1 / 19 | 20 / 0 |  |
| riders | 0 / 8 | 4 / 4 | 8 / 0 | 8 / 0 |  |
| saved-carts | 0 / 9 | 9 / 0 | 9 / 0 | 9 / 0 |  |
| scheduler | 0 / 5 | 0 / 5 | 1 / 0 (5 skipped) | 1 / 0 (5 skipped) |  |
| serial-units | 0 / 20 | 0 / 21 | 21 / 0 | 21 / 0 |  |
| shared-state | (new) | 28 / 0 | 17 / 0 | 17 / 0 |  |
| shipment-tracking | 0 / 3 | 0 / 3 | 3 / 0 | 3 / 0 |  |
| sign-in-lockout | 0 / 3 | 3 / 0 | 3 / 0 | 3 / 0 |  |
| sign-in-lockout.database | (new) | 0 / 3 | - | - | removed (R.3) |
| sku-checkout | 0 / 8 | 0 / 8 | 7 / 1 | 8 / 0 |  |
| sms-notifications | 0 / 2 | 2 / 0 | 2 / 0 | 2 / 0 |  |
| sms-notifications.database | (new) | 2 / 0 | - | - | removed (R.3) |
| split-shipments | 0 / 11 | 0 / 12 | 12 / 0 | 12 / 0 |  |
| stock-adjustments | 0 / 7 | 3 / 4 | 7 / 0 | 7 / 0 |  |
| stock-ledger | 0 / 16 | 1 / 15 | 14 / 2 | 16 / 0 |  |
| stock-ledger-concurrency | (new) | (new) | 4 / 0 | 4 / 0 |  |
| stock-ledger-migration | 0 / 9 | 0 / 9 | 0 / 9 | 0 / 9 | D.9 9: PostgreSQL migration tests |
| stock-reconciliation | 0 / 4 | 0 / 4 | 4 / 0 | 4 / 0 |  |
| stock-restore | 0 / 3 | 0 / 3 | 3 / 0 | 3 / 0 |  |
| stock-takes | 0 / 10 | 0 / 10 | 10 / 0 | 10 / 0 |  |
| stock-transfers | 0 / 12 | 0 / 12 | 12 / 0 | 12 / 0 |  |
| stock-writes | 0 / 8 | 5 / 3 | 8 / 0 | 8 / 0 |  |
| store | 0 / 11 | 10 / 1 | 11 / 0 | 11 / 0 |  |
| store-features | 0 / 19 | 18 / 1 | 19 / 0 | 19 / 0 |  |
| sub-category | 0 / 10 | 10 / 0 | 10 / 0 | 10 / 0 |  |
| support-threads | 0 / 6 | 7 / 0 | 7 / 0 | 7 / 0 |  |
| tag | 0 / 21 | 21 / 0 | 21 / 0 | 21 / 0 |  |
| tax-reprice | 0 / 6 | 0 / 6 | 0 / 6 | 6 / 0 |  |
| trigger-work | (new) | 6 / 0 | 6 / 0 | 6 / 0 |  |
| user-account | 0 / 13 | 13 / 0 | 13 / 0 | 13 / 0 |  |
| user-phone | 0 / 9 | 9 / 0 | 9 / 0 | 9 / 0 |  |
| variant | 0 / 18 | 6 / 12 | 15 / 3 | 18 / 0 |  |
| variant-migration | 0 / 8 | 0 / 8 | 0 / 8 | 0 / 8 | D.9 8: PostgreSQL migration tests |
| velocity | 0 / 8 | 5 / 3 | 8 / 0 | 8 / 0 |  |
| velocity.database | (new) | 5 / 3 | - | - | removed (R.3) |
| wishlist | 0 / 5 | 5 / 0 | 5 / 0 | 5 / 0 |  |
