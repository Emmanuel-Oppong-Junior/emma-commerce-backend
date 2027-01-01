# Emma Commerce Backend — Roadmap

Date: 2026-11-16 · Basis: `docs/audit/` (all findings cite file:line there) and `docs/audit/_work/gap-analysis.md` (capability matrix, 102 rows: 47 Absent, 17 Partial, 37 Defective, 1 Present).
Rules for executing this roadmap: [`WORKING-AGREEMENT.md`](WORKING-AGREEMENT.md). Decisions: [`ADRs/`](ADRs/README.md) (all **Accepted** by Emmanuel, 2026-11-18).

**Labels**
- **Class:** 🟥 **Launch** = must have before a real client takes real money · 🟧 **Advantage** = competitive advantage · ⬜ **Later**.
- **Size:** S ≈ ½–1 session · M ≈ 2–3 sessions · L ≈ a week · XL ≈ several weeks.
- **Run:** ∥ parallel-safe with other ∥ tasks of the same epic (touches different files) · → sequential (needs the previous task merged).
- **Task IDs:** `P<phase>-<epic>.<n>`. One task = one Claude Code session = one branch (see working agreement).

**Assumptions** (from the gap analysis; confirm with Emmanuel):
- The first client is one general-retail store selling in GHS.
- No environment holds real customer data yet. **Confirmed by Emmanuel on 2026-11-16.** So migrations are re-baselined at Prisma 7, and legacy-data backfills only need to handle dev and seed data, which may be reset instead of migrated.
- Paystack is the online payment provider.

---

## Progress

Legend: `- [x]` done (commit in brackets) · `- [ ] 🔄` in progress · `- [ ]` to do. An epic shows ✅ when every task is ticked. Detailed live state and the exact next step: [`STATUS.md`](STATUS.md).

| Phase | Done | Status |
|---|---|---|
| 0 — Stabilise | 46 / 46 | ✅ complete |
| 1 — Foundations | 30 / 30 | ✅ complete (P1-K.2–K.4 moved to P12-V, 2026-12-24) |
| 2 — Pricing & tax engine | 10 / 15 | 🔄 in progress |
| 3 — Payments & Ghana methods | 8 / 11 | 🔄 in progress |
| 4 — Inventory | 7 / 7 | ✅ complete |
| 5 — Delivery & fulfilment | 7 / 8 | 🔄 in progress (P5-D deferred) |
| 6 — Customer engagement | 14 / 17 | 🔄 in progress (N.3, S.3, L.3 deferred) |
| 7 — Vertical packs | 0 / 8 | ⏭ not in the base (built per client on top of it) |
| 8 — Admin, analytics & content | 4 / 4 | ✅ complete |
| 9 — Scale & hardening | 3 / 5 | ✅ done except T, M (parked on their triggers) |
| 10 — UAT fixes | 33 / 33 | ✅ complete (2026-12-18) |
| 11 — UAT round 2 fixes | 24 / 24 | ✅ complete 2026-12-23 |
| 12 — Deployment targets | 19 / 19 | ✅ complete 2027-01-01 |
| **All** | **197 / 227** | |

---

## Phase overview

| Phase | Goal | Depends on | Size | Class |
|---|---|---|---|---|
| **0 — Stabilise** | Make money, stock, auth, payments and REST correct and safe. Nothing new is built. | — | XL (≈ 6–8 weeks for one developer with Claude Code) | 🟥 |
| **1 — Foundations** | Accept ADRs; CI/CD; Prisma 7; worker + outbox; RBAC; observability; core schema refactor (Store, Money, variant-as-SKU, inventory ledger, order snapshots, tax lines, Ghana addresses) | 0 | XL | 🟥 |
| **2 — Pricing & tax engine** | Deterministic promotions, coupons, Ghana tax engine, price history | 1 | L | 🟥 core / 🟧 advanced promos |
| **3 — Payments & Ghana methods** | Provider port complete, COD with risk gates, reconciliation, refunds, second provider | 0, 1 | L | 🟥 (Paystack + COD) / 🟧 (2nd provider) |
| **4 — Inventory** | Multi-location stock, stock-take, lots/expiry, serials, low-stock events, suppliers/POs | 1 | L | 🟥 basic / 🟧 lots, serials / ⬜ POs |
| **5 — Delivery & fulfilment** | Zones and rate rules, Ghana addresses, shipments, riders, proof of delivery, tracking timeline | 1, 4 | L | 🟥 zones, shipments / 🟧 riders, POD |
| **6 — Customer engagement** | Notifications (SMS/WhatsApp), search, guest checkout, reviews moderation, returns/RMA, wishlists, loyalty | 1 | XL | 🟥 notifications, returns / 🟧 rest |
| **7 — Vertical packs** | Fashion, electronics, food/grocery, furniture, beauty, digital/courses, pharmacy | 1–5 | XL (per pack M–L) | 🟧 (pharmacy ⬜ until legal sign-off) |
| **8 — Admin, analytics & content** | Correct analytics, margins, reports, CMS, bulk import/export, feature flags UI | 1, 2 | L | 🟥 correct revenue / 🟧 rest |
| **9 — Scale & hardening** | Load tests to targets, caching/CDN, DR rehearsal, pooled multi-tenancy (if chosen) | all | L | 🟥 load test + DR before first promo / ⬜ pooling |
| **10 — UAT fixes** | Fix the 85 findings of the user acceptance test (`docs/uat/FINDINGS.md`): money and data loss, stuck records, security, missing everyday operations, error contract | all | XL | 🟥 S1/S2 / 🟧 rest |
| **11 — UAT round 2 fixes** | Fix the 50 findings of the second user acceptance test (`docs/uat/FINDINGS.md`, UAT-086 to UAT-135): counter money, cash refunds, guest payment, sign-in lockout, staff tools, messages | 10 | L | 🟥 S2 and security / 🟧 rest |
| **12 — Deployment targets** | One command builds a release for a VPS (Docker, PostgreSQL) or cPanel shared hosting (MySQL/MariaDB), with the database port and shared-hosting runtime cPanel needs (ADR-0018, ADR-0019) | 1, 9 | XL | 🟥 |

```mermaid
flowchart LR
  P0[Phase 0 Stabilise] --> P1[Phase 1 Foundations]
  P1 --> P2[2 Pricing & tax]
  P1 --> P3[3 Payments]
  P1 --> P4[4 Inventory]
  P4 --> P5[5 Delivery]
  P1 --> P6[6 Engagement]
  P2 --> P7[7 Vertical packs]
  P3 --> P7
  P5 --> P7
  P2 --> P8[8 Admin & analytics]
  P7 --> P9[9 Scale]
  P8 --> P9
```

### Launch line
A first real client can go live when **Phase 0 + Phase 1 + the 🟥 parts of Phases 2, 3, 5, 6 and 8 + the 🟥 parts of Phase 9** are done and the launch gate checklist (`docs/audit/SUMMARY.md` §5, full list in `docs/audit/_work/gap-analysis.md` §6) is fully ticked. The launch gate also needs the legal and tax sign-offs listed in SUMMARY decision 6.

---

## Phase 0 — Stabilise

**Goal:** close every Critical and High finding that touches money, stock, auth, payments, data exposure or the ability to deploy. Fix inside the current design where possible. The structural fixes (ledger, state machine) are introduced here only where the current design cannot be made correct.

**Scope:** findings rated Critical or High in `docs/audit/SUMMARY.md` §3. The repro tests on branch `audit/repro-tests` (`test/repro/`, 21 tests) are the acceptance tests: each must turn green.

**Exit criteria:**
- All 21 repro tests pass and are moved into the module specs.
- The unit suite is green, and `tsc` (including specs) is clean.
- CI runs on every PR.
- The e2e suite runs against a guarded test database.
- Every REST route works.
- No Critical or High finding remains open in the modules below.

**Risks:**
- The fixes touch the most fragile code (order/payment) with ~0–8% effective coverage. Mitigation: tests first, small PRs.
- Real data may exist (assumption A2). Do step P0-F.3 first.

### Epic P0-F — Safety rails and repo hygiene (do first)  ✅ complete
- [x] **P0-F.1** Line endings: add `.gitattributes` (`* text=auto eol=lf`) and Prettier `endOfLine: lf`, then run `git add --renormalize .` in one commit (needs approval) (`f2b323a`)
  - Accept: `npx eslint` reports only real issues (1 today); `prettier --check` passes · → first · S · 🟥
- [x] **P0-F.2** E2E safety: `test/setup.ts` fails fast unless `.env.test` exists and its `DATABASE_URL` database name ends in `_test`; add `.env.test.example`; fix `db.helper.ts` (`taxRate` → `tax`) (QA-02, DOC-11) (`758068c`)
  - Accept: Running e2e without `.env.test` aborts before touching any DB · Tests: Unit test of the guard · ∥ · S · 🟥
- [x] **P0-F.3** Environment inventory + secret hygiene: list every DB that ever ran the schema (ADR-0017 step 0); rotate the DB password in `.claude/settings.local.json`, `git rm --cached` it, add to `.gitignore`; add gitleaks (SEC-05/OPS-18) (`b246bf5`)
  - Accept: Inventory written to `docs/roadmap/environments.md`; file untracked; scanner runs in CI · ∥ · S · 🟥
- [x] **P0-F.4** ~~Retire `TODO.md`~~ (done 2026-11-16: moved to untracked `tmp/`). Adopt the remaining parts of the proposed `CLAUDE.md` from the working agreement (the session protocol is already in) (`ab01fcd`)
  - Accept: `CLAUDE.md` points to STATUS, ROADMAP and ADRs · ∥ · S · 🟥
- [x] **P0-F.5** Repair the unit suite: fix the 14 failing suites (8 spec drift, 1 jest path mapping `src/...`, 2 stale DI wiring, 3 real disagreements — keep the test where the test is right, e.g. `payment.repository.spec` PENDING guard) (QA-01) (`bcc995b`)
  - Accept: `npx jest` green; `npx tsc --noEmit -p tsconfig.json` clean · → after F.1 · M · 🟥
- [x] **P0-F.6** Minimal CI (GitHub Actions): `npm ci`, tsc incl. specs, eslint (no `--fix`), prettier check, jest, repro suite (allowed to fail until its fixes land, tracked as a list), `npm audit --omit=dev --audit-level=critical` (`b94e75b`)
  - Accept: CI required on PRs to `main` · → after F.5 · S · 🟥
- [x] **P0-F.7** E2E in CI against a Postgres service container; refresh the e2e specs that use the old `createOrder` input; un-comment refresh/signOut tests (DOC-12) (`9b3747b`)
  - Accept: e2e green in CI · Tests: e2e · → after F.2, F.6 · M · 🟥

### Epic P0-A — Request pipeline and access control (Critical)  ✅ complete
- [x] **P0-A.1** Context-aware request access: one `getRequest(ctx)` helper for `http` and `graphql`. Use it in `GraphqlLoggingInterceptor` (skip it for non-GraphQL), `AccessTokenGuard`, `RolesGuard`, `@ActiveUser` and the throttler guard (PLAT-01, IAM-07, UPL-01) (`e42d16e`)
  - Accept: `/payment/webhook`, `/payment/initialize`, `/upload/*`, `/health/*` work · Tests: repro `platform.repro-spec` PLAT-01, IAM-07 green; e2e smoke test hitting every REST route · → first · S · 🟥
- [x] **P0-A.2** Field-level authorization: `Review.user` → `PublicProfile {displayName}`; owner-or-admin policy on `User.addresses/orders/email/phoneNumber`, `Order.user`; `@FieldAuth` reads `req.user` (no DB) (SEC-01/USR-01/REV-01/PRD-01) (`c788131`)
  - Accept: No public or cross-user path to PII · Tests: repro `field-resolver-auth` green; **new anonymous e2e** `product{reviews{user…}}`; schema test: no `User` reachable from `@Auth(None)` roots · ∥ · M · 🟥
- [x] **P0-A.3** Public catalogue visibility: public `products`/`product`/`categories` force `isActive && status=PUBLISHED`; nested `products` on `categories` paginated (PRD-02, CAT-01, BRD-01) (`c6f5fe5`)
  - Accept: Draft/archived products are not visible anonymously · Tests: unit + e2e · ∥ · S · 🟥
- [x] **P0-A.4** GraphQL hardening: depth limit, complexity limit, alias limit; landing page off in prod; map Prisma P2002/P2003/P2025 and HTTP codes to standard GraphQL codes (PLAT-05, PERF-01, DOC-06, USR-14) (`c3000bf`)
  - Accept: Over-deep/over-cost queries rejected; FK errors return `CONFLICT` not 500 · Tests: unit tests on the plugin; e2e for an FK delete · ∥ · M · 🟥
- [x] **P0-A.5** Logging: stop logging variable values (allowlist operation name + argument *names* only); mask `authorization`; purge existing log files (PLAT-02, OBS-01) (`5e71ff2`)
  - Accept: No token/password/PII in logs · Tests: repro PLAT-02 green · ∥ · S · 🟥

### Epic P0-B — Orders and stock correctness (Critical/High)  ✅ complete
- [x] **P0-B.1** Order transition table (pure) + conditional status writes (`updateMany where status in allowedFrom`) **inside** the same `tx`; fix `updateStatus` using root client (ADR-0014; ORD-02, ORD-04) (`9028bb3`)
  - Accept: Invalid transitions → `CONFLICT`; concurrent cancels restore stock once · Tests: repro ORD-04; exhaustive transition-table unit test; integration test: 2 concurrent cancels · → first · M · 🟥
- [x] **P0-B.2** Cancel/delete/expire/refund restore stock **only** on the transition that releases it; soft delete never restores; inventory log on every restore (ORD-01, ORD-03, RET-01, INV-03, DB-06) (`a54fded`)
  - Accept: Repeat cancel rejected; delete of DELIVERED order restores nothing · Tests: repro ORD-01, ORD-03 green · → after B.1 · S · 🟥
- [x] **P0-B.3** Remove customer `finalizeOrder`; createOrder applies the **same** best-discount logic shown in `cartWithDiscount` (fixing the comparator to compare money saved), or switches discounts off until Phase 2 — Emmanuel to choose (DISC-01, DISC-02, MONEY-01, CART-02) (`94a9596`)
  - Accept: Charged total = displayed total; no client-callable total rewrite · Tests: repro DISC-01, DISC-02 green; e2e: cart total == order total == Paystack amount · ∥ · M · 🟥
- [x] **P0-B.4** Shipping: unmatched city → `BadRequest` (no silent 0); zone overlap rejected on write; deterministic lookup; store `shippingFee` and `subtotal` on Order (SHZ-01/02/03, MONEY-02, DB-04 part) (`53c3da4`)
  - Accept: No free delivery by accident · Tests: repro SHZ-01 green · ∥ · S · 🟥
- [x] **P0-B.5** Pickup orders validate an active pickup location and snapshot it (PCK-01, PCK-04) (`1d33fff`)
  - Accept: Inactive/unknown location → 400 · Tests: unit · ∥ · S · 🟥
- [x] **P0-B.6** Currency: charge currency fixed server-side to GHS; reject non-GHS products at checkout until multi-currency exists (CUR-01, CUR-02, PAY-05 part) (`ff15318`)
  - Accept: Client cannot pick currency · Tests: unit · ∥ · S · 🟥
- [x] **P0-B.7** Expiry job: also expires orders whose payment attempts are pending/failed beyond TTL; Postgres advisory lock so it runs once across instances (ORD-07, CRON-01) (`97c1978`)
  - Accept: No stock locked forever; single execution · Tests: integration test with 2 runners · → after B.1 · S · 🟥
- [x] **P0-B.8** Stock writes: product/variant update DTOs drop `quantity`/`stockStatus`; stock only via `restock/adjust` with log; `CHECK (quantity >= 0)` (PRD-03, INV-02, DB constraints M1) (`53b736f`)
  - Accept: Admin edits cannot overwrite live stock · Tests: unit + migration test · ∥ · S · 🟥
- [x] **P0-B.9** Coupons: validate and increment inside the order tx with conditional `usedCount < usageLimit`; release on cancel/expiry (CPN-01, CPN-02) (`c38316c`)
  - Accept: 20 parallel checkouts on a 10-use coupon → exactly 10 orders · Tests: integration concurrency test · ∥ · S · 🟥
- [x] **P0-B.10** Tax stop-gap: `UpdateProductInput.isTaxable` no default; reprice SQL fixed and run in the same tx as the Tax row; or freeze tax changes until Phase 2 (TAX-01, TAX-02) (`cade6c8`)
  - Accept: Product edit never drops tax; tax change atomic · Tests: integration test against Postgres (also confirms TAX-02) · ∥ · S · 🟥
- [x] **P0-B.11** Variants: hide variant purchase APIs (or block variant-priced products from checkout) until Phase 1 SKU model (VAR-01) — decision for Emmanuel; document in API docs (`f132a62`)
  - Accept: No sale at a wrong price · Tests: e2e · ∥ · S · 🟥

### Epic P0-C — Payments (ledger + webhook) (Critical/High)  ✅ complete
- [x] **P0-C.1** Payment ledger schema (ADR-0007): `PaymentIntent`, `PaymentAttempt (reference UNIQUE)`, `WebhookEvent (UNIQUE)`, `Refund (idempotencyKey UNIQUE)`, `CashCollection`; drop `orderId @unique`; forbid hard delete; remove `removePayment` + `Order→Payment` cascade (DB-01, DB-02, PAY-03, PAY-04, PERF-03) (`ddc81cb`)
  - Accept: Migration + backfill per migration step M3 (reconcile against Paystack export) · Tests: migration test; backfill dry-run report · → first · L · 🟥
- [x] **P0-C.2** Initiate: allowed only for `PLACED/PENDING` orders; new attempt per retry (never delete); amount from order; idempotency key (PAY-02, PAY-03) (`24b246f`)
  - Accept: Retry keeps old attempt; cancelled order cannot be paid · Tests: repro PAY-02, PAY-03 green · → after C.1 · M · 🟥
- [x] **P0-C.3** Verify rule: success only if provider status = success **and** amount and currency equal the attempt; order transitions via state machine; success on CANCELLED/EXPIRED → `PAYMENT_REVIEW` + auto-refund job, never revive (PAY-01, PAY-05, MONEY-04) (`01f3f13`)
  - Accept: Replay/late events cannot change terminal orders · Tests: repro PAY-01, PAY-05 green · → after C.2 · M · 🟥
- [x] **P0-C.4** Webhook: `rawBody: true`, HMAC over raw bytes, `timingSafeEqual`, insert into `WebhookEvent` (dedupe), return 200 only after persistence; processing failure → retry (in-process for now, queue in Phase 1); replace `paystack-api` with a thin client with timeouts (SEC-04, PAY-06, PERF-06) (`118c16a`)
  - Accept: Duplicate webhooks no-op; failures retried · Tests: unit (signature vectors from Paystack docs), e2e webhook test with real signature · ∥ after C.1 · M · 🟥
- [x] **P0-C.5** Reconciliation job: re-verify attempts PENDING > 15 min; nightly diff against Paystack transactions; alert on mismatch (`21260b0`)
  - Accept: Missed webhooks recovered · Tests: integration with stubbed provider · → after C.3 · S · 🟥
- [x] **P0-C.6** Refunds: conditional status transition **before** provider call with idempotency key; cap Σ refunds ≤ captured; no stock restore if already restored; record provider refund id (RET-02, RET-01) (`c5c0714`)
  - Accept: Double-click cannot double refund · Tests: integration test · → after C.3 · M · 🟥
- [x] **P0-C.7** COD: `recordCodPayment` only from out-for-delivery/processing; writes `CashCollection`; no jump to DELIVERED from any state (`52a7c2d`)
  - Tests: unit · ∥ · S · 🟥

### Epic P0-I — Identity and sessions (High)  ✅ complete
- [x] **P0-I.1** One password policy (8–128) for sign-up/sign-in/reset/change (IAM-05, IAM-06) (`d2445ad`)
  - Accept: 20-char passwords sign in · Tests: repro IAM-05 green · ∥ · S · 🟥
- [x] **P0-I.2** Refresh tokens: `jti`; conditional rotation (`updateMany where revoked=false`) in tx; reuse → revoke family; absolute lifetime; revoke all on password reset/change, email change, deactivation (IAM-02, IAM-03, IAM-04, DOC-10) (`dfac978`, `029fbce`)
  - Accept: Concurrent refresh: one wins; reused token kills session · Tests: integration concurrency test · ∥ · M · 🟥
- [x] **P0-I.3** Social login: link only when provider asserts verified email and the local account's email is verified; otherwise require sign-in to link; check Google `aud` and `email_verified`; FB `debug_token` app id; encode params, timeouts (IAM-01, IAM-11) (`eed1ce9`)
  - Accept: Pre-hijack impossible · Tests: unit with provider fixtures · ∥ · M · 🟥
- [x] **P0-I.4** Email verification on sign-up and on email change (+ re-auth); escape all email template values (IAM-09, SEC-02, NOT-07) (`d52eb01`)
  - Tests: unit + e2e · ∥ · M · 🟥
- [x] **P0-I.5** Admin safety: only SUPER_ADMIN manages admins; uploads admin-only with magic-byte allowlist and pixel limit (IAM-10, USR-03, UPL-02/03/04) (`fc59f37`)
  - Tests: unit · ∥ · S · 🟥
- [x] **P0-I.6** `forgotPassword` constant-time path + per-email rate limit (DOC-09) (`d11e961`)
  - Tests: unit · ∥ · S · 🟥

### Epic P0-O — Deployability and ops (High)  ✅ complete
- [x] **P0-O.1** Fix build entry: exclude `prisma/` from the app tsconfig (or point CMD/`start:prod` at `dist/src/main`); Docker: Node 22/24 LTS, non-root `USER`, `.dockerignore`, HEALTHCHECK, `prisma` CLI available for `migrate deploy` release step (PERF-18, OPS-01/03/04/20, DEP-01) (`a98a123`)
  - Accept: `docker build && docker run` serves `/health/live` · Tests: CI builds and smoke-runs the image · ∥ · M · 🟥
- [x] **P0-O.2** In-range security upgrades: `@nestjs/*` 10.4.22, axios, joi, qs, proxy-addr, sharp; remove unused deps (passport*, multer-storage-cloudinary, google-auth-library) (DEP-02, unused deps) — needs approval (`2549d67`)
  - Accept: `npm audit --omit=dev` no critical · Tests: CI · ∥ · S · 🟥
- [x] **P0-O.3** Env validation: explicit `NODE_ENV`, no placeholder secrets in prod, `REDIS_HOST` required in prod, `OTEL_*` validated, `.env.example` complete (PLAT-07, OPS-15) (`fd0543c`)
  - Accept: Boot fails on bad prod config · Tests: unit · ∥ · S · 🟥
- [x] **P0-O.4** Load `tracing.ts` before Nest bootstrap (`--require` / first import) behind `OTEL_ENABLED` (OBS-02) (`c51ee81`)
  - Accept: Spans exported in staging · Tests: manual + smoke · ∥ · S · 🟥
- [x] **P0-O.5** Health: readiness = DB (+ Redis if required); Cloudinary moved to a non-gating check (HLT-01) (`66eb517`)
  - Tests: unit · ∥ · S · 🟥
- [x] **P0-O.6** Missing indexes: `OrderItem(orderId)`, `Payment` reference unique (in C.1), `Order(createdAt)`; drop redundant indexes (PERF-02, ANA-05, DB-21) (`26efe7d`)
  - Accept: `EXPLAIN` on hot queries uses indexes · Tests: migration · ∥ · S · 🟥
- [x] **P0-O.7** Email sending: check Resend `{error}`; `.catch` on fire-and-forget; send payment-confirmation email (NOT-01, NOT-02, NOT-05) — full queue in Phase 1 (`e18cf27`)
  - Accept: Failures logged as errors · Tests: unit · ∥ · S · 🟥

### Epic P0-D — Audit and analytics correctness (High)  ✅ complete
- [x] **P0-D.1** Audit log in the same tx for refunds, role changes, user archive/delete, price/coupon/discount/tax/zone changes, COD recording, stock adjustments (AUD-01..04) (`90b6bb8`)
  - Accept: Every privileged mutation audited · Tests: unit per mutation (auth-matrix style) · ∥ · M · 🟥
- [x] **P0-D.2** Revenue = paid/collected orders minus refunds; consistent definition across reports (ANA-01, ANA-02, ANA-03) (`2324739`)
  - Accept: Reports reconcile with payments · Tests: unit with fixtures · ∥ · S · 🟥
- [x] **P0-D.3** Docs: bring `FRONTEND_API_DOCUMENTATION.md` in line with code for all 12 High and 17 Medium discrepancies; document the 32 undocumented operations (DOC-01..12) (`ddb1d87`)
  - Accept: Doc matches `schema.gql` · ∥ (last in phase) · M · 🟥

**Phase 0 parallelism:**
1. P0-F.1 → F.5 → F.6 is the critical path, and F.2–F.4 run in parallel with it.
2. Once F.6 is in place, epics A, B, C, I, O and D can proceed in parallel, each with its own branch and session.
   - Within each epic, follow its → markers.
   - B and C both touch `order.service.ts` and the order status, so B.1 must merge before C.3.

---

## Phase 1 — Foundations

**Goal:**
- Have the accepted architecture decisions in place.
- Have the core schema ready for every vertical.
- Have infrastructure that can run more than one instance safely.

**Depends on:** Phase 0, and ADRs 0001–0004, 0007–0009, 0011–0014 and 0017 **Accepted**.

**Exit criteria:**
- The variant/SKU, Money, Store, inventory ledger, order snapshot and tax line models are live.
- Migrations M5–M9 and M12–M14 are complete, with reconciliation reports reviewed.
- The worker process runs the outbox.
- RBAC permissions are enforced with an auth-matrix test.
- CI includes the drift and schema-diff gates.
- Structured logs, error tracking and alerts are live.

**Risks:**
- The data migration is the biggest risk (M7, ambiguous stock).
- The frontend breaks at the `Money` type change.
- Mitigations: expand/contract, deprecation windows, reconciliation queries.

### P1-K — CI/CD & deploy  ✅ complete (K.2–K.4 moved to Phase 12)
> Accept: Gates block bad PRs; restore rehearsed · Run: ∥ · L · 🟥
- [x] **P1-K.1** `prisma migrate diff --exit-code` gate + `graphql-inspector` breaking-change gate (`13c25c2`)
- **P1-K.2** Image build + push; staging deploy; `migrate deploy` release job per client DB → moved to **P12-V.1** (2026-12-24: hosting chosen, a VPS with Docker; bundle shipped over SSH instead of a registry)
- **P1-K.3** IaC for one client environment (managed Postgres with PITR, Redis, object storage) → moved to **P12-V.1** (a compose stack on the VPS; nightly dumps instead of PITR)
- **P1-K.4** Backup restore rehearsal runbook (timed) → moved to **P12-V.2**

### P1-P — Prisma 7 (ADR-0017)  ✅ complete
> Accept: All tests green on Prisma 7 · Run: → first schema work · M · 🟥
- [x] **P1-P.1** Upgrade to Prisma 7 + `prisma.config.ts` + driver adapter (`@prisma/adapter-pg`), Node 24; run concurrency integration tests (`848cf59`)
- [x] **P1-P.2** Re-baseline migrations (no real data) + order numbers from 10001 + CI check rejecting edits to applied migrations (`c181408`, `c6e712a`)

### P1-J — Worker, outbox, Redis (ADR-0009/0011)  ✅ complete
> Accept: Each job runs once across 2 instances; failed jobs visible · Run: J.1 → J.2 → (J.3 ∥ J.4) · L · 🟥
- [x] **P1-J.1** Redis required; Redis-backed throttler, cache, locks (`7213213`; locks stay on Postgres advisory locks)
- [x] **P1-J.2** `OutboxEvent` + relay + BullMQ + `ROLE=worker` process (`1a342e1`)
- [x] **P1-J.3** Move crons (expiry, reconciliation, low-stock) to repeatable jobs (`ba08366`)
- [x] **P1-J.4** Move emails and webhook processing onto queues with retries + DLQ (`02dcbbc`)

### P1-R — RBAC (ADR-0013)  ✅ complete
> Accept: Matrix test in CI · Run: R.1 → R.2; R.3 ∥ · L · 🟥
- [x] **P1-R.1** Permissions + roles + `StaffAssignment`; `@RequirePermission`; migration M12 [ce27858]
- [x] **P1-R.2** Auth-matrix snapshot test over all operations [b2a88de]
- [x] **P1-R.3** TOTP MFA for staff; step-up for sensitive actions [730fc79]

### P1-S — Store & Money (ADR-0001/0004)  ✅ complete
> Accept: Money arithmetic tests (allocation, rounding); no float money in pricing paths · Run: S.1 ∥ S.2 → S.3 → S.4 · L · 🟥
- [x] **P1-S.1** `Store` row + settings from env; per-store order counter (`1750f17`)
- [x] **P1-S.2** `Money` value object + lint ban on `Number()` money (`87e6746`)
- [x] **P1-S.3** Widen money columns `Decimal(14,2)` (M6) (`3fdf84d`)
- [x] **P1-S.4** GraphQL `Money` type replacing `Float` in place, `Decimal` inputs (Emmanuel 2026-11-18: no deprecation window) (`687829a`)

### P1-V — Variant as SKU + catalogue model (ADR-0002/0003)  ✅ complete
> Accept: Variants purchasable at variant price/stock (VAR-01 closed) · Run: V.1 → V.2 → V.3; V.4 ∥ · XL · 🟥
- [x] **P1-V.1** `ProductType`, `AttributeDefinition`, options/values, capability columns [47f374b]
- [x] **P1-V.2** Default SKU per product + convert size/colour (M7 a–b) with reconciliation report [1346b3e]
- [x] **P1-V.3** Cart/order/stock reference `variantId` end to end [22ebb06]
- [x] **P1-V.4** Attribute validation module (pure) used by admin create/update [c185063]

### P1-N — Inventory ledger (ADR-0008)  ✅ complete
> Accept: Concurrency tests: last unit sold once; repeat release no-ops · Run: → after V.2 · L · 🟥
- [x] **P1-N.1** `StockLocation`, `InventoryLevel`, `StockReservation`, `StockMovement` (M7 c–d) [3d7aa0a]
- [x] **P1-N.2** Reserve at placement, consume at capture/dispatch, release on cancel/expiry — all conditional [aab5a0c, 76de3d8]
- [x] **P1-N.3** Nightly reconciliation Σ movements = onHand [c7bc7d8]

### P1-O — Order snapshots & tax lines (ADR-0006/0014)  ✅ complete
> Accept: Σ lines + adjustments + tax + shipping = grand total (property test) · Run: → after V.3 · L · 🟥
- [x] **P1-O.1** Order totals/currency/pricingVersion + line snapshots + `OrderAdjustment` + `OrderLineTax` (M8; legacy = pricingVersion 0, no invented tax) [f03848a]
- [x] **P1-O.2** Order/payment/fulfilment state machines complete (statuses `PLACED…COMPLETED`, `PAYMENT_REVIEW`, history table M4) [0c523a0]

### P1-G — Ghana addresses  ✅ complete
> Accept: Checkout works without zip code · Run: ∥ · M · 🟥
- [x] **P1-G.1** Address model (region enum, city/town, area, landmark, optional GhanaPostGPS with lenient validation, recipient, phone, lat/lng; zipCode optional) (M9, ADR-01) (`850b31b`)
- [x] **P1-G.2** Phone E.164 normalisation + uniqueness (M13) (`a3a60fd`)

### P1-L — Observability  ✅ complete
> Accept: Alerts fire in staging drills · Run: ∥ · M · 🟥
- [x] **P1-L.1** JSON logs with correlation id propagated to jobs [bc9d565, 1f30351]
- [x] **P1-L.2** Error tracking (Sentry or equivalent) [7572113]
- [x] **P1-L.3** Metrics (HTTP/GraphQL latency, queue depth, webhook failures) + alerts [013a032]

### P1-U — Upgrades  ✅ complete
> Accept: All gates green · Run: U.2 ∥, U.1 → after P.1 · L · 🟥
- [x] **P1-U.1** NestJS 12 + `@nestjs/graphql`/`@nestjs/apollo` 14 + Apollo Server 5 on Express 5, Jest 30 (DEP-03, DEP-06) (`e85a399`)
- [x] **P1-U.2** TypeScript 5.9, ESLint 10 flat config + typescript-eslint 8, bcrypt 6, cloudinary 2, sharp 0.35, OpenTelemetry, test libs and types (DEP-04, DEP-07, DEP-09) (`24995e3`, `dae541e`, `5c8196b`, `87e6e5b`)

**Phase 1 ordering:**
1. K and P first.
2. Then J, R and S run in parallel, alongside G and L.
3. Then V → N → O, which are sequential and the riskiest.
4. U can run in a quiet window after P.

---

## Phase 2 — Pricing & tax engine (ADR-0005, 0006)
**Goal:** one pure pricing function; the quote shown equals the amount charged; Ghana tax handled correctly. **Exit:** property tests on the engine; tax adviser sign-off on rounding/base/shipping (SUMMARY decision 6); price history audited.

### P2-A — Engine core  ✅ complete
> Run: → · L · 🟥
- [x] **P2-A.1** `price(cart, ctx) → Quote` pure module with line/order adjustments + allocation [a6dff54]
- [x] **P2-A.2** createOrder uses quote inside tx; quote hash shown to client and checked [148e522]

### P2-B — Promotions  ✅ complete
> Run: B.1 → B.2 → (B.3 ∥ B.4 ∥ B.5 ∥ B.6) · L · 🟥 B.1–B.3 / 🟧 B.4–B.6
- [x] **P2-B.1** `Promotion`/`CouponCode`/`Redemption` (M10) replacing Discount/Coupon [6fa614d]
- [x] **P2-B.2** Stacking groups, exclusivity, priority, best-saving [40a3acc]
- [x] **P2-B.3** Per-user/global limits, first-order, segment [41a7e69]
- [x] **P2-B.4** Flash sales (time window + quantity cap) [e4b5180]
- [x] **P2-B.5** BXGY, tiered/volume, spend-X-save-Y [61df1ce]
- [x] **P2-B.6** Free-shipping promos [0335bac]

### P2-T — Tax
> Run: T.1 → T.2 → (T.3 ∥ T.4); T.5 later · L · 🟥 T.1–T.4 / ⬜ T.5
- [ ] **P2-T.1** `TaxComponent`/`TaxClass`/`TaxRate` effective-dated; seed 2026 regime (VAT 15%, NHIL 2.5%, GETFund 2.5%, non-compounding)
- [ ] **P2-T.2** Inclusive/exclusive pricing per store; per-component rounding
- [ ] **P2-T.3** Exempt/zero-rated classes (medicines, unprocessed food)
- [ ] **P2-T.4** Invoice/receipt PDF with tax breakdown; credit notes
- [ ] **P2-T.5** GRA E-VAT integration (after adviser confirms obligation)

### P2-H — Price history  ✅ complete
> Run: ∥ · S · 🟧
- [x] **P2-H.1** `PriceChange` audit on every price write; admin view [274b332]

### P2-W — B2B  ✅ complete
> Run: ∥ · M · ⬜
- [x] **P2-W.1** Price lists per customer group, quantity tiers, MOQ [08335d4]

## Phase 3 — Payments & Ghana payment methods (ADR-0007)

### P3-A — Provider port  ✅ complete
> Run: → · M · 🟥
- [x] **P3-A.1** `PaymentProvider` interface + Paystack adapter refactor (from P0-C) [80fa66c]
- [x] **P3-A.2** Store-level encrypted provider config [df4f233]

### P3-B — Pay on delivery  ✅ complete
> Run: B.1 → B.2; B.3 ∥ · M · 🟥 (if COD at launch)
- [x] **P3-B.1** [582ab6c] SMS-OTP phone verification before COD
- [x] **P3-B.2** [582ab6c] Risk gates (open COD per phone/address, basket cap, area allow-list, blacklist, optional MoMo deposit)
- [x] **P3-B.3** [f13dd43] Cash collection + rider remittance + discrepancy report

### P3-C — Refund ops  🔄 in progress
> Run: → · M · 🟥
- [x] **P3-C.1** [60049f5] Partial refunds per line/amount; refund reasons; customer notifications
- [ ] **P3-C.2** MoMo refund path (confirm Paystack support)

### P3-D — Second provider
> Run: → · M · 🟧
- [ ] **P3-D.1** Flutterwave adapter (API re-verify on every webhook)
- [ ] **P3-D.2** Provider routing/fallback

### P3-E — Fraud & chargebacks  ✅ complete
> Run: ∥ · M · 🟧
- [x] **P3-E.1** [49be665] Velocity checks (orders/payments per phone/IP/card)
- [x] **P3-E.2** [ba4b120] Chargeback/dispute records

## Phase 4 — Inventory (ADR-0008) ✅ complete

### P4-A — Locations ✅ complete
> Run: → · M · 🟥 A.1 / 🟧 A.2
- [x] **P4-A.1** [3d76487] Multi-location stock + fulfilment location rule
- [x] **P4-A.2** [84923ab] Transfers between locations

### P4-B — Operations ✅ complete
> Run: ∥ · M · 🟥
- [x] **P4-B.1** [13e59dc, 94825a8] Adjustments with reasons, stock-take with variance
- [x] **P4-B.2** [76d7f00] Low-stock events → staff notifications (replace 6-hourly scan)

### P4-C — Lots & expiry ✅ complete
> Run: → · L · 🟧 (🟥 for food/pharmacy clients)
- [x] **P4-C.1** [747d7e4, c4a4d37] `Lot` with expiry; FEFO allocation; expired lots unsellable; expiring-stock report

### P4-D — Serials ✅ complete
> Run: ∥ · M · 🟧
- [x] **P4-D.1** [32c457d, 1ca4ca3] `SerialUnit` (IMEI) assignment at pick; warranty start

### P4-E — Purchasing ✅ complete
> Run: ∥ · L · ⬜
- [x] **P4-E.1** [d41df4b, 58d2f78] Suppliers, purchase orders, receiving into lots

## Phase 5 — Delivery & fulfilment

### P5-A — Rates ✅ complete
> Run: → · M · 🟥 A.1 / 🟧 A.2
- [x] **P5-A.1** [dad23a0] `DeliveryZone`/`ZoneArea`/`RateRule` (flat, by zone, by weight/size, free above threshold) replacing city strings (M9)
- [x] **P5-A.2** [d93c42e] Delivery slots (date/time windows)

### P5-B — Shipments ✅ complete
> Run: → · L · 🟥
- [x] **P5-B.1** [b044c5d] `Shipment` + items (split/partial fulfilment) + status timeline
- [x] **P5-B.2** [b635e32] Customer-visible tracking timeline (polling + SMS milestones)

### P5-C — Riders & POD ✅ complete
> Run: → · M · 🟧
- [x] **P5-C.1** [cc6a3e2] Rider role + assignment + mobile-friendly endpoints
- [x] **P5-C.2** [ad3830c] Proof of delivery (photo/OTP/signature)

### P5-D — Couriers
> ⬜
- [ ] **P5-D.1** Courier port + one integration when a client needs it (REST `/integrations/v1`)

### P5-E — Pickup ✅ complete
> Run: ∥ · S · 🟥
- [x] **P5-E.1** [0d96532] Pickup points with hours/contacts; ready-for-pickup notification

## Phase 6 — Customer engagement

### P6-N — Notifications (ADR-0015)
> Run: N.1 → (N.2 ∥ N.3 ∥ N.4) · L · 🟥 N.1–N.2 / 🟧 N.3–N.4
- [x] **P6-N.1** Templates (escaped, versioned) + preferences + consent [82796c2]
- [x] **P6-N.2** SMS adapter (Hubtel/mNotify) with sender ID [6a1dc94]
- [ ] **P6-N.3** WhatsApp via BSP
- [x] **P6-N.4** In-app feed [ca95363]

### P6-R — Returns/RMA ✅ complete
> Run: → · L · 🟥
- [x] **P6-R.1** Item-level returns (M11), reasons, windows per product type (Act 772 14-day rule + exemptions), inspection, restock/disposition, refund or exchange [af9d06c]

### P6-S — Search (ADR-0010)
> Run: S.1 → S.2; S.3/S.4 later · L · 🟥 S.1 / 🟧 S.2–S.4
- [x] **P6-S.1** Fix filters (inStock, price range, subcategory) + `websearch_to_tsquery` + GIN + pg_trgm [237d126]
- [x] **P6-S.2** Attribute facets [fa0578d]
- [ ] **P6-S.3** Meilisearch adapter (when triggered)
- [x] **P6-S.4** Autocomplete, synonyms [c1f97d8]

### P6-G — Guest & carts ✅ complete
> Run: ∥ · M · 🟧
- [x] **P6-G.1** Guest checkout with phone/email verification [bcd6881]
- [x] **P6-G.2** Saved carts, abandoned-cart recovery (SMS/WhatsApp) [62ba1be]
- [x] **P6-G.3** Recently viewed [3211b97]

### P6-V — Reviews ✅ complete
> Run: ∥ · M · 🟧
- [x] **P6-V.1** Verified purchase, DB unique (user, product), moderation queue, media, rating aggregates [7efd6ff]
- [x] **P6-V.2** Product Q&A [a4e8bd2]

### P6-L — Loyalty
> Run: ∥ · L · ⬜
- [x] **P6-L.1** Loyalty points [9aed656]
- [x] **P6-L.2** Referrals [6b0f5c9]
- [ ] **P6-L.3** Store credit / wallet / gift cards (**legal sign-off first — BoG e-money**)

## Phase 7 — Vertical packs (each pack = product types + attribute sets + capability flags + rules)
> **Not part of the base (Emmanuel, 2026-11-25):** each client's vertical features are built on top of the base when a client needs them.

### P7 — Fashion & beauty
> Depends: V, P6-S · M · 🟧
- [ ] **Fashion & beauty** Size charts, fit notes, swatches, per-variant images

### P7 — Electronics & phones
> Depends: P4-D · M · 🟧
- [ ] **Electronics & phones** Condition (new/refurb/used), warranty, IMEI serials (P4-D)

### P7 — Food & groceries
> Depends: P4-C, P5-A.2 · L · 🟧
- [ ] **Food & groceries** Weight/UoM pricing (per kg/bunch/crate), substitutions, perishable delivery windows, FEFO (P4-C), FDA vendor licensing data

### P7 — Furniture
> Depends: P5-A · M · 🟧
- [ ] **Furniture** Dimensions/weight freight rules, assembly option, made-to-order lead times, bulky delivery

### P7 — Digital & courses
> Depends: P3, O.2 · L · 🟧
- [ ] **Digital & courses** No-shipping fulfilment, entitlements/licences, download limits, enrolment hooks, subscriptions

### P7 — Pharmacy
> Depends: **Legal sign-off (decision 6)**, P4-C, R · XL · ⬜ until sign-off
- [ ] **Pharmacy** Rx-required flag, prescription upload (Ghana-hosted private storage, ADR-0016), pharmacist approval workflow (`rx.approve`), quantity limits, restricted items, courier restrictions, NEPP link

### P7 — Bundles, pre-orders, back-orders, MOQ
> Depends: P1-V, P2 · M · 🟧
- [ ] **Bundles, pre-orders, back-orders, MOQ** Bundle SKUs, pre-order/back-order stock states, minimum order quantity

### P7 — Services/bookings
> L · ⬜
- [ ] **Services/bookings** Appointment slots

## Phase 8 — Admin, analytics & content ✅ complete

### P8-A — Analytics ✅ complete
> L · 🟥 sales/margin / 🟧 rest
- [x] **P8-A** Sales, margins (cost price on SKU), AOV, conversion, cohorts, inventory valuation, expiring stock, coupon performance; pre-aggregated by jobs [d5c53ea]

### P8-C — Content ✅ complete
> M · 🟧
- [x] **P8-C** Banners, homepage sections, collections, SEO slugs/meta, redirects [6678552]

### P8-I — Import/export ✅ complete
> M · 🟧
- [x] **P8-I** CSV/Excel bulk products & stock via jobs with validation report [2efd90b]

### P8-F — Feature flags ✅ complete
> S · 🟥
- [x] **P8-F** Store-level vertical/feature toggles + admin UI endpoints [96f0d0f]

## Phase 9 — Scale & hardening (L, C, D done; T, M parked on their triggers)

### P9-L — Load test ✅ complete
> M · 🟥 (before first promotion)
- [x] **P9-L** k6 scenarios from `03-performance-review.md` §8 against staging at client peak ×3; fix regressions [fc26039]

### P9-C — Caching/CDN ✅ complete
> M · 🟧
- [x] **P9-C** Persisted queries + CDN for anonymous catalogue; event-driven invalidation [b7af954]

### P9-D — DR ✅ complete
> S · 🟥
- [x] **P9-D** Quarterly restore drills; zero-downtime migration playbook [bdd1ea7]

### P9-T — Pooled tenancy
> XL · ⬜
- [ ] **P9-T** Only if ADR-0001 revisit trigger fires: `storeId` + RLS + merge tooling

### P9-M — Marketplace
> XL · ⬜
- [ ] **P9-M** Only after legal sign-off: sellers, sub-orders, commissions, split payouts

## Phase 10 — UAT fixes (from `docs/uat/FINDINGS.md`)
> Added 2026-12-15 (Emmanuel) after the C11 user acceptance test: 85 open findings (S1 2 · S2 19 · S3 45 · S4 19). Every finding sits in exactly one task below. Rules: a repro test that fails before the fix (`test/repro/` or the module's e2e), then the fix; mark each finding `Fixed in <commit>` in `FINDINGS.md` (index row and section) when its task merges. Epics are lanes by module, so tasks of different epics run in parallel; tasks inside an epic are → unless marked ∥.
>
> **Waves:** 1 money, data and security (S1/S2) + testability · 2 everyday staff and customer tasks (S2) · 3 the tasks waiting on a decision · 4 remaining S3/S4 · 5 the cross-cutting error-contract and docs sweep, last because it touches every module.

### P10-P — Payments & refunds ✅ complete
> Lane: `src/payment/`, `src/returns/` (refunds) · 🟥
- [x] **P10-P.1** (ecf98cb) Wave 1 · S · A late success after a declined attempt captures the payment (or flags it for review) instead of being ignored; `verifyPayment` on a settled attempt returns it unchanged (UAT-019 S1, UAT-020)
- [x] **P10-P.2** (a2e9ad2) Wave 1 · M · Refund lifecycle follows Paystack: PROCESSED only on `refund.processed`, `refund.failed` → FAILED, a sweep (and a staff action) settles refunds left SENDING; "refund sent" only once sent (UAT-024, UAT-077)
- [x] **P10-P.3** (5efe5a0) Wave 2 · S · Late-payment refunds announced to staff (alert + queue); customers see refunds on the payment and on the return (UAT-079, UAT-023, UAT-008)
- [x] **P10-P.4** (5efe5a0) Wave 2 · S · Staff read an order's payment attempts (guest orders too); `/payment/initialize` returns a documented shape; a working callback page/URL (UAT-004, UAT-022, UAT-021)

### P10-O — Orders & fulfilment ✅ complete
> Lane: `src/order/`, `src/cart/`, `src/pricing/` (O.4 only) · 🟥
- [x] **P10-O.1** (6e82134) Wave 1 · M · A refunded unit is never shipped again; a returned shipment or a refund of undelivered units restocks/asks for inspection and lets the order complete (UAT-058, UAT-078)
- [x] **P10-O.2** (8f24005) Wave 2 · M · Staff order search (number, phone, name, email, date, fulfilment type, payment method); `userOrders` paged; the counter sees whose order it is (UAT-043, UAT-009, UAT-044)
- [x] **P10-O.3** Wave 4 · S · Idempotent `createOrder` (a double submit returns the order); local Ghana numbers accepted at `createOrder` (UAT-076, UAT-036) [7a8b45b]
- [x] **P10-O.4** Wave 4 · M · `Cart.summary` from the engine without delivery; promotions named on quote, cart and order adjustments (UAT-014, UAT-037) [bc09145]
- [x] **P10-O.5** Wave 4 · M · Order receipt / VAT invoice; "buy again" (UAT-038, UAT-039) · Depends: P10-A.2 (store address) [7f68c58]

### P10-C — Catalogue & inventory ✅ complete
> Lane: `src/products/`, `src/brand/`, `src/categories/`, `src/inventory/` · 🟥 C.1 / 🟧 rest
- [x] **P10-C.1** (784b834) Wave 1 · S · A product with stock, ledger, purchasing, transfer, lot or serial history cannot be deleted, only archived (FKs restricted); a brand in use cannot be deleted (UAT-049 S1, UAT-050)
- [x] **P10-C.2** Wave 3 · M · One product state (draft, published, archived) instead of two switches `[breaking-api]` (UAT-051) [36f5b15]
- [x] **P10-C.3** Wave 4 · M · Inventory: stock-take unknown cost null not 0.00; unique location names; no transfer at an inactive location; low-stock alerts stay pending without a recipient; a staff low-stock list; internal stock settings staff-only (UAT-054, UAT-055, UAT-085, UAT-084, UAT-057, UAT-018) [9fa68c7]
- [x] **P10-C.4** (61851a6) Wave 2 · M · One public rule for storefront taxonomy reads; sort products by price, rating and popularity (UAT-002, UAT-012)
- [x] **P10-C.5** Wave 4 · M · Related products on a product; BXGY and tier offers on the product page (UAT-016, UAT-053) [9f95f1f]

### P10-S — Security hardening ✅ complete
> Lane: `src/iam/`, `src/payment/cash/` (S.3), throttler config · 🟥
- [x] **P10-S.1** (41c6d17, 3a80e15) Wave 1 · M · (UAT-029 closed as not reproducible, Emmanuel 2026-12-18) Second-factor attempts limited per account and challenge; sign-in answers alike for unknown emails (dummy hash) with per-account lockout; fast sign-in after a password change; an archived account cannot sign in (UAT-070, UAT-026, UAT-029, UAT-064)
- [x] **P10-S.2** Wave 4 · S · A reused refresh token revokes the session; sign-out ends the access token (`sid` check); `trust proxy` from config (UAT-072, UAT-028, UAT-071) [fca1e58]
- [x] **P10-S.3** (6748dfb) Wave 1 · S · A collector cannot receive their own remittance; repricing needs a pricing permission the clerk lacks; staff-written reasons hidden from customers; NUL characters refused as `BAD_USER_INPUT` (UAT-045, UAT-052, UAT-073, UAT-074)

### P10-A — Admin, store setup & operations ✅ complete
> Lane: `src/iam/` staff/users (A.1), store settings + seeds (A.2), `src/worker/`, `src/imports/`, `src/analytics/`, `src/shipping-zones/` (A.3–A.5) · 🟥 A.1, A.2 / 🟧 rest
- [x] **P10-A.1** (8ac2c24) Wave 2 · M · Audit log query; `users` filters work; delete an unused custom role (UAT-010, UAT-059, UAT-001)
- [x] **P10-A.2** (8ac2c24) Wave 2 · M · Store business address, GhanaPost GPS and logo; a VAT-registered store keeps its TIN; bootstrap the first Owner without sample data (UAT-066, UAT-067, UAT-069)
- [x] **P10-A.3** Wave 4 · S · Maintenance jobs retry a pool timeout; a stuck APPLYING import is retried, failed or cancellable (UAT-065, UAT-080) [ea3958b]
- [x] **P10-A.4** Wave 4 · S · Reports and limits: cancelled paid orders not counted as sold; margin report and shipping zones within the cost limit; inclusive one-day exports (UAT-060, UAT-083, UAT-003, UAT-068) [66cb14d]
- [x] **P10-A.5** Wave 4 · S · Delivery zones: a town scoped to its region; no closure in the past (UAT-061, UAT-062) [041d3d7]

### P10-K — Customer account & engagement ✅ complete
> Lane: `src/users/`, `src/addresses/`, `src/cart/` (K.1), `src/guest-checkout/`, `src/notifications/`, `src/referrals/`, `src/content/` · 🟥 K.2, K.3, K.5 / 🟧 rest
- [x] **P10-K.1** Wave 4 · M · Names kept as typed; resend the verification email; a default address; `clearCart` without a cart; guest cart merged at sign-in (UAT-025, UAT-031, UAT-033, UAT-035, UAT-034) [c584303]
- [x] **P10-K.2** (35c6bf7) Wave 2 · S · Guest order lookup by order number + phone (link re-sent by SMS, no enumeration) and staff "resend guest link" (UAT-013)
- [x] **P10-K.3** (35c6bf7) Wave 2 · M · Messages for cancellation/expiry, return decisions, answered questions, security changes, points expiry, failed delivery, staff alerts for disputes and cash shortfalls; referral status and reason visible (UAT-081, UAT-047, UAT-041)
- [x] **P10-K.4** Wave 3 · M · A customer contacts the store about an order and reads the reply; Support sees open conversations (UAT-040) [1fed49d]
- [x] **P10-K.5** Wave 3 · M · Close my account and export my data (Data Protection Act 2012) (UAT-032) [574393f]
- [x] **P10-K.6** Wave 4 · S · Content pages (terms, privacy, returns, delivery, FAQ, about) by path (UAT-017) [df7b786]

### P10-W — Walk-in sale ✅ complete
> L · 🟥
- [x] **P10-W.1** Wave 3 · L · A cashier sells to a customer in the shop: stock leaves the shop's location, cash or MoMo taken, receipt (UAT-046) [9d3d060]

### P10-T — Testability ✅ complete
> M · 🟥 (unblocks the 8 ⛔ journeys)
- [x] **P10-T.1** (62e085c) Wave 1 · M · Dev-only SMS/email outbox readable by a script or staff, and an image-upload stub; production unchanged (UAT-011)

### P10-E — Error contract ✅ complete
> Last: touches every module · 🟧
- [x] **P10-E.1** (8c3a13d) Wave 5 · S · Rate-limit refusals: `TOO_MANY_REQUESTS` + `reason: RATE_LIMITED` + seconds to wait; HTTP 429 on REST (UAT-027)
- [x] **P10-E.2** (21dc78e..8e9ae43) Wave 5 · L · A `reason` on every refusal a client branches on, same failure same code (UAT-082 and UAT-015, UAT-056, UAT-005, UAT-007, UAT-030, UAT-042, UAT-048, UAT-063, UAT-075)

### P10-D — Docs ✅ complete
- [x] **P10-D.1** (f372491) Wave 5 · S · `FRONTEND_API_DOCUMENTATION.md` drift (UAT-006)

## Phase 11 — UAT round 2 fixes (from `docs/uat/FINDINGS.md`) ✅ complete
> Added 2026-12-19 (Emmanuel: "Plan Phase 11") after the C12 round 2 user acceptance test: 50 open findings, UAT-086 to UAT-135 (S2 4 · S3 16 · S4 30). Same rules as Phase 10: every finding sits in exactly one task; a repro test that fails before the fix, then the fix; mark each finding `Fixed in <commit>` in `FINDINGS.md` (index row and section) when its task merges. Epics are lanes by module, so tasks of different epics run in parallel; tasks inside an epic are → unless marked ∥. Tasks marked **Decision Dn** start only once Emmanuel has answered Dn (`STATUS.md` → Waiting on Emmanuel; each has a proposed default).
>
> **Waves:** 1 the four S2 money items, the security items and the seed/testability fix · 2 everyday staff and customer tools (S3) · 3 the tasks waiting on a decision · 4 S4 polish · 5 the error-contract pass, last because it touches every module.

### P11-P — Payments & cash ✅ complete
> Lane: `src/payment/` (incl. `cash/`, `settings/`), `src/order/counter-sale/` (P.1) · 🟥
- [x] **P11-P.1** Wave 1 · S · A walk-in sale takes an idempotency key (a double submit returns the first sale); a MoMo reference is normalised (trimmed, upper case) before the uniqueness check and stored so (UAT-090 S2, UAT-091 S2) (4c95bce)
- [x] **P11-P.2** Wave 1 · M · **Decision D2** · Cash refunded from a till comes off it: the refund names who paid it out, their unremitted amount and `codCashReport` net it, and a remittance's expected amount follows (UAT-093 S2) (9fd54d8)
- [x] **P11-P.3** Wave 1 · S · A guest without an email can pay online (a placeholder address Paystack accepts, or the email asked at online guest checkout); a provider rejection at initialize is a reasoned refusal, not a masked 502 (UAT-114 S2) (e2750b5, 42433c6)
- [x] **P11-P.4** Wave 2 · S · A payment that lands after cancellation is explained to the customer (message now and when the refund is sent) and the order shows the payment taken and awaiting refund, not CANCELLED (UAT-135) (86d9e56)
- [x] **P11-P.5** Wave 2 · S · Paystack keys tried against Paystack when saved (refused with a reason when rejected); the callback must be https in production (UAT-119) (38b1e93)
- [x] **P11-P.6** Wave 4 · S · `Payment.paymentMethod` an enum with consistent values (seed included) `[breaking-api]`; `orderPayments` of an unknown order is `NOT_FOUND` (UAT-087, UAT-088) (9ac3a45)

### P11-O — Orders, counter & fulfilment ✅ complete
> Lane: `src/order/` (incl. `receipt/`, `counter-sale/` after P.1), `src/delivery/`, `src/returns/` (O.1) · 🟥 O.1, O.2 / 🟧 rest
- [x] **P11-O.1** Wave 2 · M · A walk-in sale can be returned or voided with its stock put back; the receipt shows each unit's serial/IMEI and warranty end, falls back to the selling shop's address, and a refunded sale gets a credit note · Depends: P11-P.1 (UAT-092, UAT-094, UAT-100) (95b177a, b8d3bc2, 70dc187, 6befac5)
- [x] **P11-O.2** Wave 2 · S · Failed deliveries reach staff (alert to `order.fulfil` holders, `orders` filter by shipment status); staff need a reason for FAILED_DELIVERY as riders do; a RETURNED shipment tells staff what to do next (UAT-097, UAT-106) (70cfd47)
- [x] **P11-O.3** Wave 3 · M · **Decision D4** · Riders keep recipient phone and address only while a delivery is open (past ones minimised) and read their own unremitted cash (UAT-098) (a37d9f6)
- [x] **P11-O.4** Wave 4 · S · Counter-sale refusals in sale terms, checked before the sale is built; the VAT split per line, not per unit × quantity (pricing engine: bump `PRICING_VERSION`); staff see a refund's method and note on the order; `viewOrder` of an unknown id is `NOT_FOUND`; an empty-cart quote names no internal id and has a reason (UAT-096, UAT-109, UAT-128, UAT-112) (526f91f)

### P11-C — Catalogue & search ✅ complete
> Lane: `src/products/` (search), `src/brand/`, `src/users/` (C.1 search only), `src/inventory/low-stock/`, `src/shipping-zones/` (C.2) · 🟧
- [x] **P11-C.1** Wave 2 · M · Staff find a variant by SKU or barcode (search and an exact lookup for the counter); `users` finds a customer by any Ghana phone form and by first and last name (UAT-095) (0f3b6df, dec582e)
- [x] **P11-C.2** Wave 4 · S · Brand names unique ignoring case and spacing, trimmed; a product created at or below its threshold raises a low-stock alert; zone towns and areas shown as typed; `relatedProducts` over its limit refused with a reason (UAT-129, UAT-110, UAT-108, UAT-107) (4a87612)

### P11-S — Security & access ✅ complete
> Lane: `src/iam/` (authentication, MFA, roles), `src/loyalty/` settings (S.4) · 🟥
- [x] **P11-S.1** Wave 1 · M · **Decision D1** · A stranger cannot lock someone out of sign-in at will (revisits the wave 1 lockout default); the account holder is told when their password or second factor is locked (UAT-130, UAT-131) (64b99ac)
- [x] **P11-S.2** Wave 1 · S · A refresh token revoked by sign-out is refused without ending the account's other sessions (only a rotated token is theft); a refresh that stalls on the database is a retryable `SERVICE_UNAVAILABLE` (UAT-127, UAT-132) (64b99ac)
- [x] **P11-S.3** Wave 3 · M · The Owner resets a staff member's two-factor (step-up, audited, re-enrol at next sign-in); a user regenerates their own recovery codes (UAT-118) (a5d82fd, b18ce9f)
- [x] **P11-S.4** Wave 3 · S · **Decision D3** · Who may do what: loyalty rates, Owner-only permissions in custom roles (MFA required), unique role names, the Inventory clerk's share of products, returns and stock-take variances (UAT-117, UAT-123, UAT-122, UAT-104, UAT-105, UAT-111) (3783fdb)

### P11-A — Admin & operations ✅ complete
> Lane: `src/audit-log/`, `src/commons/` (logging), `src/jobs/`, `src/worker/`, store settings, `src/owner-bootstrap/`, `docs/runbooks/` · 🟧
- [x] **P11-A.1** Wave 4 · M · Audit trail: sign-in, sign-out and lockout events; case-insensitive filters and actor by email; the list of entity and action names; the created account's email kept; no entry for a save that changes nothing (UAT-120, UAT-121) (9981db8)
- [x] **P11-A.2** Wave 4 · S · Dismiss a failed job; `jobs.manage` holders alerted when jobs fail; store support phone in any Ghana form; go-live runbook, `OWNER_*` in `.env.example`, the bootstrapped Owner's email verified; `rebuildAnalytics` refuses future days (UAT-124, UAT-125, UAT-126) (3228e36)
- [x] **P11-A.3** Wave 4 · S · Expected refusals logged once and below error level; password hashing cost and sign-in throughput measured and decided; cart and checkout latency rechecked under the P9-L load test (UAT-134, UAT-133, UAT-113) (a03527d)

### P11-K — Customer account & messages ✅ complete
> Lane: `src/notifications/`, `src/guest-checkout/` and throttler config (K.2), `src/data-protection/` (K.3) · 🟧
- [x] **P11-K.1** Wave 2 · S · The verification email carries a link like the reset email; emails signed with the store's trading name; a counter pickup is "collected", not "delivered"; the early cash refusal says what to do (UAT-115, UAT-102, UAT-101) (bccb2ed)
- [x] **P11-K.2** Wave 2 · S · Limits a shared network can live with: guest checkout counted per cart or phone where there is one, per-IP limits raised for verification and reset emails, every limit in the documentation's table (UAT-116) (e3b5acf)
- [x] **P11-K.3** Wave 4 · S · `closeMyAccount` input and password required in the schema `[breaking-api]` (UAT-089) (f0a4cc6)

### P11-E — Error contract ✅ complete
> Last: touches every module · 🟧
- [x] **P11-E.1** Wave 5 · S · Field-level refusals carry `reason` and `permissions` at the top level of `extensions` in production; `refusal-contract.spec.ts` covers field middleware (UAT-099) (85fff28)

### P11-T — Testability & seed ✅ complete
> Lane: `prisma/seeders/`, `src/commons/` Cloudinary config, `.env.example` · 🟧
- [x] **P11-T.1** Wave 1 · S · Demo customers get a default address; locally, Cloudinary values that cannot work fall back to the upload stub (or fail at startup with a clear message), so uploads can be tested (UAT-086, UAT-103) (5d1e151)

## Phase 12 — Deployment targets: VPS (PostgreSQL) and cPanel (MySQL, no Redis)
> Added 2026-12-24 (Emmanuel: a deployment pipeline for a VPS with Docker and PostgreSQL and for cPanel shared hosting with MySQL, one command per target; "Include MySQL port"; "Accept, start wave 2"; "cpanel does not provide redis, should not be required for cpanel deployment"). Decisions: [ADR-0018](ADRs/0018-database-portability.md) (database portability, Accepted) and [ADR-0019](ADRs/0019-shared-hosting-runtime.md) (shared-hosting runtime without Redis, Accepted with Emmanuel's change). P1-K.2–K.4 moved here.
>
> **Waves:** 1 VPS target · 2 MySQL toolchain ∥ database job queue · 3 MySQL baseline and e2e harness ∥ security state without Redis · 4 MySQL guards and trigger replacements ∥ MySQL search ∥ the rest without Redis · 5 raw SQL: inventory ∥ orders and payments ∥ analytics and imports · 6 raw SQL: the rest ∥ one-process role · 7 CI on three databases → cPanel bundle → first deploy on Emmanuel's host.
>
> **From wave 3 on, a task is done only when its e2e subset passes on PostgreSQL 16 with Redis, and on MySQL 8.4 and MariaDB 10.11 with `STATE_BACKEND=database`** (once those exist), and every schema change ships in both migration histories.

### P12-V — VPS target (Docker, PostgreSQL, Redis) ✅ complete
> Lane: `deploy/vps/`, `scripts/release/`, `docs/runbooks/deploy-vps.md`, `package.json` scripts · 🟥
- [x] **P12-V.1** (75356e3) Wave 1 · M · `npm run release -- vps` builds one bundle: image, compose stack (PostgreSQL 16, Redis 7, migrate step, API, worker, Caddy with automatic HTTPS, nightly dumps), server script. `npm run deploy -- vps <user@host>` ships it over SSH: pre-deploy dump, migrations, restart, health wait, rollback. The first run generates every internal secret (was P1-K.2, P1-K.3)
- [x] **P12-V.2** (75356e3) Wave 1 · S · Timed restore from the VPS dumps (`emma.sh restore`), rehearsed by a committed drill (was P1-K.4)

### P12-D — Database portability (ADR-0018) ✅ complete
> Lane: `prisma/`, `src/prisma/`, test harness (D.1–D.3), then one lane per module group (D.4–D.8) · 🟥 for cPanel
- [x] **P12-D.1** (cf21ada) Wave 2 · L · ∥ MySQL toolchain, and the code compiles against both clients. Schema transform (pure, tested) writes `prisma/mysql/schema.prisma` (`npm run schema:mysql`); MySQL Prisma config and client generation; `@prisma/adapter-mariadb` chosen by `DATABASE_URL`, with the MySQL session settings. `src/prisma/dialects/`: build dialect, case-insensitive filters, list accessors (PostgreSQL keeps native arrays), transaction locks (the 18 advisory-lock sites move to it). Every MySQL-client type error fixed (lists, `has` permission filters, insensitive filters, `createManyAndReturn`/`updateManyAndReturn`). PostgreSQL behaviour unchanged; the generated MySQL DDL applies cleanly to MySQL 8.4 and MariaDB 10.11
- [x] **P12-D.2** (d4328d1) Wave 3 · L · → MySQL baseline migration (Prisma DDL; CHECKs; generated-column uniques for the partial indexes; FULLTEXT; the rows PostgreSQL migrations seed; `TransactionLock` rows), the MySQL drift check with its emulation list, and the e2e harness on MySQL 8.4 and MariaDB 10.11 (containers, `scripts/e2e/run.sh` dialect option, test helpers). First full e2e run on MySQL recorded as the failure baseline for D.3–D.8. From D.1: the baseline sets the binary collation (Prisma's DDL uses `utf8mb4_unicode_ci`) and case-insensitive collations on the columns read through `caseInsensitive`; raw inserts supply JSON defaults (Prisma fills them, the DDL has none); MySQL 8 over plain TCP needs `allowPublicKeyRetrieval=true` or TLS in `DATABASE_URL`; the mariadb driver turns on IGNORE_SPACE (built-in function names become reserved); `Tag.name`/`Tax.name` have no DTO length limit and are capped at 191 on MySQL; InnoDB lock waits time out after 50 s · Depends: D.1
- [x] **P12-D.3** (2390739) Wave 4 · M · ∥ MySQL guard-trigger SQL and its installer (reports when the host refuses triggers). Application implementations, used on MySQL, of the value-producing triggers: slugs and redirects, invoice and credit-note numbers, phone verification (the product search text moved to D.6) · Depends: D.2
- [x] **P12-D.4** (d6b5a17) Wave 5 · M · ∥ Raw SQL portable: inventory (stock ledger, lots, stock-takes, low stock, locations, serials, transfers, awaiting dispatch)
- [x] **P12-D.5** (6e8fae9) Wave 5 · L · ∥ Raw SQL portable: orders, payments, cash, refunds and returns, loyalty, promotions, referrals, COD, fraud
- [x] **P12-D.6** (9593013) Wave 4 · M · ∥ MySQL `ProductSearch` adapter: search, facets, suggestions, synonyms (FULLTEXT and a `LIKE` fallback), and the application-maintained `Product.searchText` on MySQL (moved from D.3, so one lane writes and reads it) · Depends: D.2
- [x] **P12-D.7** (4c328a1) Wave 5 · M · ∥ Raw SQL portable: analytics rollups and reports, imports
- [x] **P12-D.8** (a3a89f8) Wave 6 · M · ∥ Raw SQL portable: everything else (users and staff, reviews, Q&A, recently viewed, purchasing, MFA, brands, tax, support threads, store, slots, related products, loaders, price history, owner bootstrap, outbox relay, notifications, data protection, redirects, abandoned carts, addresses, variants, seeders). Found in wave 4: on MariaDB `$queryRaw` returns a JSON column as a string, so the outbox relay publishes `payload` as text and consumers break (outbox, notifications-queue specs)
- [x] **P12-D.9** (7c3e5b0) Wave 7 · M · CI: generated MySQL schema fresh (`npm run schema:mysql && git diff --exit-code prisma/mysql/schema.prisma`), typecheck against the MySQL client, MySQL drift, e2e on MySQL 8.4 and MariaDB 10.11 with `STATE_BACKEND=database` (sharded). `CLAUDE.md` dialect rules and the definition of done (both histories, three e2e runs)

### P12-R — Running without Redis (ADR-0019 rule 4) ✅ complete
> Lane: `src/jobs/`, `src/worker/`, `src/outbox/`, the four processors and the enqueue sites (R.1); `src/iam/`, `src/phone-verification/`, `src/delivery/code/`, `src/fraud/`, `src/guest-checkout/` (R.2); throttler, caches, APQ, store features, analytics counters, CDN, dev outbox, health, config (R.3) · 🟥 for cPanel
- [x] **P12-R.1** (5ca92b5) Wave 2 · L · ∥ Database job queue behind a `BackgroundJobs` port (BullMQ adapter unchanged by default; `STATE_BACKEND=database` selects the database adapter): `BackgroundJob` and `JobSchedule` tables, idempotent enqueue, delays, attempts with backoff, `SKIP LOCKED` claims with leases, schedules from the existing cron patterns (pure matcher), failed jobs kept 30 days with `failedJobs`/`retryFailedJob`/`dismissFailedJob` and staff alerts, outbox relay and every enqueue site through the port. Built and tested on PostgreSQL; MySQL once D.2 lands
- [x] **P12-R.2** (c6cf17b; MySQL migration 1259b32) Wave 3 · M · ∥ Security state in the database when `STATE_BACKEND=database`: session revocations and generations, step-up verifications, SMS codes and limits, delivery codes, sign-in attempts, gates, known networks and lockout notices, guest-link counters, velocity counters. Same rules and lifetimes; expired rows purged by a maintenance job
- [x] **P12-R.3** (9135bca; spec fix 949297c) Wave 4 · M · ∥ The rest without Redis: database rate-limit storage, in-memory caches (response cache, persisted queries, store features), database funnel counters, CDN purges and the dev outbox off, health checks; `REDIS_HOST` not required when `STATE_BACKEND=database`; the e2e suite runs in database mode · Depends: R.1, R.2

### P12-C — cPanel target (ADR-0019) ✅ complete
> Lane: `src/main.ts`, `src/process-role.ts`, `deploy/cpanel/`, `scripts/release/` (cpanel target), `docs/runbooks/deploy-cpanel.md` · 🟥 for cPanel
- [x] **P12-C.1** (2836f9a) Wave 6 · S · ∥ `ROLE=all` (API and worker in one process, one health listener), Passenger entry file, metrics off there
- [x] **P12-C.2** (72888ad) Wave 7 · M · `npm run release -- cpanel` (RHEL-compatible build container, MySQL client, Linux native modules, one zip), `deploy/cpanel/check-host.sh`, the cPanel runbook (database and user, Node app, environment, upload, migrations, guards, keep-alive cron) and a drill: the bundle with `ROLE=all` and `STATE_BACKEND=database` against MySQL, no Redis · Depends: D.9, R.3, C.1
- [x] **P12-C.3** (72888ad) Wave 7 · S · The full store journey on the emulated cPanel host (P12-C.2's drill containers, MySQL 8.4 and MariaDB 10.11): the app's own host check, store reachable through Passenger, a test order placed and paid, its emails sent (to a stand-in) and scheduled jobs run; the drill is the acceptance test that the zip runs fully. No access to Emmanuel's host (his decision, 2026-12-31: one command gives a zip to drop and extract) · Depends: C.2, C.4
- [x] **P12-C.4** (72888ad) Wave 7 · M · No Terminal on the host (Emmanuel, 2026-12-31): once the database and user exist in cPanel and the zip is extracted with File Manager, every step is a cPanel screen (Setup Node.js App, Cron Jobs) and the app sets itself up at first start and after each update: it listens at once and answers 503 with a reason until ready; checks the database before changing it; makes the secrets it can, once; migrates in the background under a database lock (a dump first on updates where the host has `mysqldump`); installs the guards all or none (a refusal logged); creates the first Owner from `OWNER_*` while none exists; on a failed step stays in a clear 503 state, recoverable without a shell (documented and drilled). Updates and rollback by extracting a zip. The drill proves it with no shell step after the unzip; the VPS target is unchanged · Depends: C.2

### P12-U — User acceptance on both deployment targets ✅ complete
> Added 2026-12-31 (Emmanuel: "run the apps in containers that simulate exactly the 2 environment and perform UAT on them"; plan accepted with "Go ahead"). Lane: `scripts/release/` (drills' `--uat` mode), `ops/loadtest/stubs/`, the test console's proxy target, `docs/uat/` · 🟥
- [x] **P12-U.1** (870b85e; MySQL 8.4 suite skipped, Emmanuel 2027-01-01) · L · The VPS drill and the cPanel drill gain `--uat`: they stop once the store is live and keep it running on fixed ports (VPS through Caddy over HTTPS, cPanel on MySQL 8.4 and on MariaDB 10.11 through Apache and Passenger), production mode, the demo store seeded, every provider a local stand-in (Paystack, Resend, plus Hubtel SMS and Cloudinary, content readable for codes and links). Scripted environment checks per environment, the console's Playwright smokes, then the persona journeys (`../emma-commerce-test-console/docs/uat/JOURNEYS.md`) walked on each; findings in `docs/uat/FINDINGS.md` tagged with the environment; a journey × environment result table · Depends: C.4, V.2

---

## Migration strategy (summary)

The full step-by-step plan is in `docs/audit/_work/gap-analysis.md` §5 (steps M1–M14). The rules:

1. **Step 0 (P0-F.3): inventory every environment.**
   - If no environment holds real data, re-baseline once at Prisma 7 (ADR-0017).
   - Otherwise reconcile each environment and run `migrate resolve`.
   - Export the full Paystack transaction history.
2. **Expand → backfill → switch → contract.** Each step ships as its own release. No release both starts depending on a new column and drops the old one.
3. **Backfills** are idempotent, batched (5k rows or fewer per transaction) and run as jobs, not inside `prisma migrate`.
   - Each backfill writes a **reconciliation report** of rows it could not map deterministically.
   - **Never guess money.** Two rules follow:
     - Taxable products with a null `basePrice` are reported, not reverse-computed.
     - Legacy orders get `pricingVersion = 0` and no invented tax lines.
4. **Constraints** are added `NOT VALID`, then `VALIDATE`d after a clean-up query proves zero violators. Large indexes are built `CONCURRENTLY` outside the migration transaction.
5. **Before every contract step:** a PITR-capable backup and a timed restore rehearsal.
6. **Payment history (M3)** is rebuilt from the Paystack export. Unknown successful references are DB-01 victims (customers charged on orders still marked unpaid). They go to ops for refund or fulfilment.
7. **Products that have variants (M7) need the merchant to decide which stock count is true.** The default:
   - keep the variant counts and report the product count;
   - add an archived "Legacy" variant to anchor historical order lines.
8. **Frontend-breaking changes** (`Money` type, variant-aware cart) ship behind deprecation windows. The CI schema-diff gate catches accidental breakage.
9. **Nightly reconciliation queries** catch dual-write bugs. They check:
   - Σ stock movements = on-hand;
   - Σ order lines + adjustments + tax + shipping = grand total;
   - Σ refunds ≤ captured.

## Parallel vs sequential (summary)
- **Sequential spine:**
  1. P0-F.1 → F.5 → F.6
  2. P0-B.1 → (B.2, B.7) and P0-C.1 → C.2 → C.3 → (C.5, C.6)
  3. P1-K/P → P1-V → P1-N → P1-O
  4. P2-A → P2-B
  5. P4-A → P5-B
- **Parallel lanes once CI exists:**
  - **Phase 0:** epics A, B, C, I, O and D can each run in their own session. B and C coordinate on `order.service.ts`.
  - **Phase 1:** J, R, S, G, L and U.2 run in parallel.
  - **Phases 2–6:** run in parallel lanes as long as no two sessions edit the same module.
  - **Phase 7:** vertical packs are independent of each other.
