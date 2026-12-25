# ADR-0018 — Database portability: PostgreSQL on a VPS, MySQL/MariaDB on shared hosting

Status: **Accepted** (Emmanuel, 2026-12-24: "Accept, start wave 2") · Date: 2026-12-24 · Decision owner: Emmanuel · Amends ADR-0008 (database guards), ADR-0010 (search), ADR-0017 (migration history)

**Refinement before implementation (2026-12-24, rule 2):** PostgreSQL keeps its native list columns; only the MySQL schema turns them into JSON arrays. The code reads them through accessors that accept both, and writes plain arrays, which both clients accept. That is the same portability with no PostgreSQL data migration.

## Context
Emmanuel (2026-12-24): deploy to a VPS with Docker and PostgreSQL, and to cPanel shared hosting, where usually only MySQL (often MariaDB) is offered. He chose to include the MySQL port after seeing its cost.

What the code relies on today (measured on `dev` 16fd795):
- **Migrations:** 98 (7,285 lines of SQL) with 55 named triggers plus the catalogue purge triggers created in loops, 34 functions (31 PL/pgSQL, several statement-level with transition tables), 184 CHECK constraints, 14 partial unique indexes, `tsvector` + `pg_trgm` search.
- **Raw SQL:** 259 calls in 63 source files: 58 `FOR UPDATE`, 9 `FOR SHARE`, 8 `OF <table>` lock clauses, 18 transaction advisory locks, 136 `::` casts, `FILTER`, `LATERAL`, `ON CONFLICT`, `RETURNING`, `interval` literals, `encode(sha256(...))`.
- **Prisma:** the datasource provider is fixed in the schema. 10 list columns and 9 `mode: 'insensitive'` filters exist only on PostgreSQL ([scalar lists](https://www.prisma.io/docs/orm/prisma-client/special-fields-and-types/working-with-scalar-lists-arrays), [case sensitivity](https://www.prisma.io/docs/orm/prisma-client/queries/case-sensitivity)). `@prisma/adapter-mariadb` 7.10.1 (MySQL and MariaDB) matches the installed Prisma 7.10.1.
- **Tests:** 1,370 e2e tests in 128 specs run on PostgreSQL; 17 test files run raw SQL.

What shared hosting imposes:
- MySQL 8.x or MariaDB 10.x/11.x, chosen by the host; no server settings (FULLTEXT token size, stopwords, default collation) can be changed.
- No superuser. With binary logging on, MySQL may refuse `CREATE FUNCTION` and `CREATE TRIGGER` to a user without `SUPER`/`SET_USER_ID` unless `log_bin_trust_function_creators=1`, which is deprecated since 8.0.32 ([MySQL manual](https://dev.mysql.com/doc/refman/8.0/en/stored-programs-logging.html), [bug 116622](https://bugs.mysql.com/bug.php?id=116622)). The application cannot count on its triggers existing.

## Options
1. **PostgreSQL stays the reference; a MySQL schema is generated from it; SQL is made portable, with a small dialect module for the rest; two migration histories.**
2. Lowest common denominator on both: drop the triggers and PostgreSQL features everywhere. Weakens the VPS deployments to match shared hosting.
3. A separate MySQL branch. Diverges within weeks.

## Decision (recommended: option 1)
1. **PostgreSQL is the reference.** `prisma/schema.prisma` and `prisma/migrations/` keep their role, and VPS deployments run PostgreSQL 16. Nothing on that side gets weaker; its triggers stay.
2. **One data model both databases can express**, done first, on PostgreSQL:
   - The 10 list columns become JSON arrays, read through typed accessors. The four `permissions: { has }` lookups filter in code (a handful of staff rows).
   - The 9 case-insensitive filters go through one helper. It sends `mode: 'insensitive'` on PostgreSQL; on MySQL those columns get a case-insensitive collation.
   - The GraphQL API does not change.
3. **The MySQL schema is generated, never hand-edited.** A pure, unit-tested transform writes `prisma/mysql/schema.prisma` from the reference:
   - provider `mysql`;
   - PostgreSQL-only preview features and `searchVector` dropped;
   - partial unique indexes removed (emulated in SQL, rule 5);
   - `String` columns sized `VarChar` when indexed, `Text`/`MediumText` otherwise.

   `npm run schema:mysql` regenerates it, and CI fails when it is stale (like `schema.gql`). The client is chosen at build time: development, unit tests and the VPS image use the PostgreSQL client; the cPanel bundle and the MySQL CI jobs generate the MySQL client into the same `src/generated/prisma` path. CI type-checks the code against both.
4. **Runtime.**
   - The `DATABASE_URL` scheme picks the driver adapter: `postgresql://` uses `@prisma/adapter-pg`; `mysql://` uses `@prisma/adapter-mariadb`, a new dependency. Startup fails if the URL does not match the generated client's provider.
   - MySQL sessions are set up so raw SQL means what it means on PostgreSQL:
     - `READ COMMITTED` isolation (PostgreSQL's default; InnoDB's REPEATABLE READ adds gap locks);
     - `sql_mode` plus `ANSI_QUOTES` (double-quoted identifiers, as our SQL writes them) and `PIPES_AS_CONCAT`;
     - `time_zone = '+00:00'`;
     - tables in `utf8mb4` with the binary collation (case-sensitive comparisons and unique keys, like PostgreSQL).
   - Text sorts by code point, so name ordering can differ from PostgreSQL's locale sort.
5. **A second migration history**, `prisma/mysql/migrations/`, starting from one baseline. The baseline is the DDL Prisma generates from the MySQL schema, plus hand-written MySQL SQL for:
   - the CHECK constraints (enforced from MySQL 8.0.16 and MariaDB 10.2; PostgreSQL-only expressions rewritten);
   - partial unique indexes as stored generated columns with a unique index (for example, one default address per user);
   - FULLTEXT indexes;
   - 4,096 `TransactionLock` rows (rule 7);
   - the rows the PostgreSQL migrations seed (system staff roles, store row, default stock location, and the rest).

   From then on, **every migration that changes the schema ships in both histories, in the same commit**. CI applies both and checks for drift; the MySQL check ignores the generated-column emulation through an explicit list.
6. **The application works without triggers on MySQL.**
   - **Triggers that produce values the application relies on** get an application implementation, used on MySQL behind small ports whose PostgreSQL implementation leaves the work to the trigger (so PostgreSQL behaviour does not change). These are: slugs and slug redirects, the product search text, invoice and credit-note numbers, and clearing phone verification when the number changes.
   - **Guard triggers** (append-only ledgers, the payment-ledger delete ban, remit-once, shipment and return quantity caps, the return customer rule) are a separate SQL file. A deploy step applies it when the host allows triggers and reports when it does not. Without it, the application's own checks (row locks and conditional updates) still hold; only the database's second line of defence is missing. The e2e tests that probe a guard run only where it is installed.
   - **No CDN purge events on MySQL** (they are statement-level triggers). Shared-hosting deployments have no CDN adapter; cached public responses expire within 60 s (+30 s stale).
7. **Raw SQL.**
   - Rewrite to SQL both databases accept wherever possible:
     - window functions instead of `LATERAL`;
     - `CASE` sums instead of `FILTER`;
     - `IN (...)` lists instead of `= ANY`;
     - timestamps computed by the injected clock and passed as parameters instead of `interval` literals;
     - `CAST(... AS DECIMAL(p,s))`;
     - Prisma `upsert`/`createMany({ skipDuplicates })` instead of `ON CONFLICT`.
   - The rest goes through one dialect module (`src/prisma/dialects/`):
     - enum parameters (PostgreSQL casts);
     - lock clauses (`FOR SHARE`, `FOR NO KEY UPDATE`, `OF <table>`);
     - transaction locks (`pg_advisory_xact_lock` on PostgreSQL; on MySQL a row lock on the `TransactionLock` row picked by the key's hash, released at commit like the PostgreSQL lock, with `SKIP LOCKED` for try-locks);
     - the analytics customer-key hash;
     - JSON access.
   - No dialect-specific code outside that module and the search adapters.
8. **Search: a MySQL adapter of the `ProductSearch` port** (ADR-0010).
   - InnoDB FULLTEXT over the product name and an application-maintained search-text column, boolean-mode queries ranked by name match, then text match.
   - The trigram fallback becomes a `LIKE` word match. Synonyms, facets and suggestions behave as on PostgreSQL.
   - Known differences, from host settings we cannot change: words under 3 characters and InnoDB stopwords are not indexed (the `LIKE` fallback finds them), and ranking differs.
9. **Supported versions:** MySQL 8.0 or later and MariaDB 10.6 or later (enforced CHECKs, `SKIP LOCKED`, window functions, JSON). CI runs the full e2e suite on PostgreSQL 16 (as now), MySQL 8.4 and MariaDB 10.11.
10. **Not on MySQL** (documented): the DR drill and `verify.sql`/`fingerprint.sql` (PostgreSQL tools; MySQL relies on the host's backups and `mysqldump`), the `pg_stat_statements` load-test setup, and CDN purges.

## Consequences
- Every schema change from now on costs a second migration and a MySQL e2e run (definition of done).
- A MySQL deployment is weaker in three places: guards enforced only by the application when the host refuses triggers, search quality, and no CDN purge.
- CI runs the e2e suite three times.
- `ANSI_QUOTES` is verified only by the e2e suite on MySQL. If Prisma's own MySQL SQL conflicts with it, raw SQL moves to a quoting helper instead.

## Reversibility
Moderate. Dropping MySQL later means deleting its schema, history, adapter and dialect branches; the PostgreSQL side works throughout.
