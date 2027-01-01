# User acceptance findings

Everything found while testing the store as its users would (console phase C11, journeys in the console's `docs/uat/JOURNEYS.md`): bugs, missing capabilities, dead ends, performance, security and API problems. **This is the backlog for backend fix work:** pick open findings by severity, fix them under the normal roadmap rules (repro test first), then mark them `Fixed in <commit>`. It replaces the Open section of the console's `BACKEND-ISSUES.md` (items moved here as UAT-001 to UAT-011 on 2026-12-15; its Fixed section stays there as history).

## Round 2 summary (C12-U.7, 2026-12-19)

**Scope.** Every journey walked again after Phase 10 through the test console and the API (Guest, Customer, Cashier, Rider, Support, Manager, Inventory clerk, Owner), 10 new journeys for the Phase 10 features (walk-in sale, support threads, account closure and data export, content pages, audit trail), and the cross-cutting checks: all 415 operations as every persona (2,914 calls), isolation, sessions, input, races, dead ends, speed, error contract, notifications, data consistency (`scripts/dr/verify.sql` clean, `salesReport` equal to SQL), feature switches. SMS codes came from the dev outbox; Paystack test card and MoMo payments were made in a real browser (card, late payment, split refund, dispute). Automated: 101 tests in 8 spec files (`e2e/uat-*.spec.ts` in the console); the full run on 2026-12-19 passed 94 in 30.3 min, and the 2 failures (C-24, X-06) plus 5 skipped behind them hit the per-IP order velocity limit (more than 30 orders an hour from one address), not a defect; they are re-run separately.

**Round 1.** Of the 85 findings, 72 were confirmed fixed by re-running their journeys, 4 by code (UAT-065, 069, 077, 084: the failure cannot be forced locally), 6 are partly fixed (UAT-011, 016, 021, 023, 060, 078; each status says what is left, and the rest is a round 2 finding), 1 was docs-only (UAT-006, spot-checked) and 2 were closed before (UAT-029, 031). Nothing regressed.

**Verdict.** The everyday store works end to end for every persona, including the gaps round 1 found (order search, walk-in sales, support, audit log, account closure). Before real customers: fix the four S2 items below, which take money twice or lose track of it. The S3 items are mostly missing everyday tools and hardening.

**Open findings: 1** (of UAT-086 to UAT-135; S4 1; fixed in Phase 11: 10 in wave 1, 12 in wave 2, 8 in wave 3, 17 in wave 4, 1 in wave 5, then UAT-133). Open: UAT-113 (watch item: re-run the load test on a dedicated host).

### Round 2 fix order

Tracked as **Phase 11** of the roadmap (`docs/roadmap/ROADMAP.md`, tasks `P11-<epic>.<n>`; each finding is named in exactly one task; four decisions D1 to D4 in `STATUS.md`).

1. **Money (S2).**
   - [UAT-090](#uat-090-a-double-submitted-walk-in-sale-is-recorded-twice): a double-submitted walk-in sale is recorded twice (add an idempotency key, as `createOrder` has).
   - [UAT-091](#uat-091-a-momo-reference-is-accepted-again-in-another-case-or-with-spaces): a MoMo reference is accepted again in another case (normalise before the uniqueness check).
   - [UAT-093](#uat-093-cash-handed-back-at-the-counter-never-leaves-the-till): cash refunds never leave the till, so the cashier comes up short.
   - [UAT-114](#uat-114-a-guest-without-an-email-cannot-pay-online): a guest without an email cannot pay online.
2. **Security and access (S3).**
   - [UAT-130](#uat-130-anyone-can-lock-any-account-staff-included-out-of-sign-in): anyone can lock any account out of sign-in; [UAT-127](#uat-127-a-signed-out-refresh-token-sent-again-ends-every-session-of-the-account): a replayed signed-out token ends every session; [UAT-118](#uat-118-nobody-can-reset-a-staff-members-two-factor-after-a-lost-phone): no two-factor reset for staff.
   - [UAT-117](#uat-117-a-manager-can-multiply-the-cash-value-of-every-customers-points): the Manager can change what points are worth; [UAT-119](#uat-119-paystack-keys-are-saved-without-checking-them-and-the-callback-may-be-any-http-url): Paystack keys and callback unchecked; [UAT-098](#uat-098-riders-keep-every-past-customers-address-and-phone-and-cannot-see-the-cash-they-hold): riders keep past customers' addresses.
3. **Everyday staff tools (S3).** [UAT-095](#uat-095-staff-cannot-find-a-product-by-sku-or-barcode-or-a-customer-by-a-local-phone-or-full-name) (SKU/barcode lookup, customer search by local phone and full name), [UAT-092](#uat-092-a-walk-in-sale-cannot-be-returned-or-voided) (return or void a walk-in sale), [UAT-097](#uat-097-nobody-on-the-staff-side-is-told-about-a-failed-delivery) (failed deliveries list), [UAT-094](#uat-094-the-receipt-of-a-phone-sale-has-no-imei-or-warranty) (IMEI and warranty on the receipt).
4. **Customer messages (S3).** [UAT-135](#uat-135-a-customer-whose-payment-arrives-after-cancellation-is-not-told-it-will-be-refunded) (late payment on a cancelled order), [UAT-115](#uat-115-the-verification-email-has-no-link-only-a-raw-token) (verification link), [UAT-116](#uat-116-per-ip-limits-on-guest-checkout-and-account-emails-are-too-tight-for-a-shared-network) (per-IP limits for shared networks).
5. **Error contract (S3, one pass).** [UAT-099](#uat-099-field-level-refusals-carry-the-reason-only-inside-originalerror) (field refusals lose their reason in production), [UAT-128](#uat-128-vieworder-with-an-unknown-id-answers-internal_server_error) (`viewOrder` unknown id is a 500), [UAT-129](#uat-129-brand-names-are-unique-only-as-typed-and-stored-untrimmed) (brand names unique as typed); with the S4 API items 088, 089, 107, 112.
6. **S4 polish**, taken when its module is next touched: UAT-086, 087, 096, 100 to 113, 120 to 126, 131 to 134. UAT-103 (image uploads locally) is a local env fix and unblocks C-25, C-26 and M-03.

## Round 1 summary (C11-U.10, 2026-12-15)

**Scope.** 119 journeys walked through the test console and the API as Guest, Customer, Cashier, Rider, Manager, Inventory clerk, Support and Owner, plus 12 cross-cutting checks (authorization over all 381 operations, isolation, tokens, input, races, dead ends, speed, errors, notifications, data consistency, feature switches). Results: 47 ✅ passed, 52 ⚠️ partly, 6 ❌ failed, 8 ⛔ blocked by a provider (SMS, email, image storage: UAT-011), 6 🕳 no way to do it. Automated: 55 tests in 8 spec files (`e2e/uat-*.spec.ts` in the console), all passing on the final re-run (12.1 min, 2026-12-15).

**Verdict.** The core works: browse, search, cart, checkout, Paystack (test mode with webhooks), cash on delivery, fulfilment with riders and proof of delivery, returns, refunds, loyalty, inventory, purchasing, reports. Ledgers and reports agree with the orders (X-11), every operation refuses personas without its permission (X-01) and customers cannot reach each other's data (X-02). Not ready for real customers until the S1 and S2 items below are fixed: two lose money or data, several leave orders or refunds stuck, and some everyday staff and customer tasks have no operation.

**Open findings: 85** (S1 2 · S2 19 · S3 45 · S4 19). By type: Gap 30, Bug 19, API 16, Security 10, Performance 4, Dead end 4, Docs 1, Testability 1. None fixed yet.

### Fix order

Tracked as **Phase 10** of the roadmap (`docs/roadmap/ROADMAP.md`, tasks `P10-<epic>.<n>`; each finding is named in exactly one task).

1. **Money and data loss (S1).**
   - [UAT-019](#uat-019-a-success-after-a-declined-attempt-is-ignored-customer-charged-order-unpaid): customer charged, order left unpaid.
   - [UAT-049](#uat-049-deleting-a-product-wipes-its-stock-ledger-purchase-lines-and-serials): deleting a product wipes its stock ledger, purchase lines and serials.
2. **Money moves wrongly or gets stuck (S2).**
   - [UAT-058](#uat-058-a-refunded-unit-is-shipped-again): a refunded unit is shipped again.
   - [UAT-077](#uat-077-a-refund-with-an-unknown-outcome-stays-sending-forever): a refund stays SENDING forever.
   - [UAT-078](#uat-078-a-returned-shipment-or-a-refund-of-undelivered-units-leaves-the-order-in-fulfilment-forever): an order stays in fulfilment after a returned shipment.
   - [UAT-024](#uat-024-paystack-refunds-are-recorded-processed-while-paystack-still-has-them-pending): refunds recorded PROCESSED while Paystack still has them pending.
   - [UAT-020](#uat-020-verifypayment-on-a-settled-attempt-is-a-500): `verifyPayment` on a settled attempt is a 500.
   - S3 that fits here: [UAT-079](#uat-079-nobody-is-told-to-send-the-refund-of-a-late-payment), a late payment's refund waits unannounced.
3. **Security (S2, then S3).**
   - S2:
     - [UAT-070](#uat-070-two-factor-codes-can-be-guessed-without-a-per-account-limit): two-factor codes can be guessed without a per-account limit.
     - [UAT-045](#uat-045-a-collector-can-record-receiving-their-own-cash): a collector records receiving their own cash.
   - S3 (one hardening pass):
     - [UAT-064](#uat-064-an-archived-account-still-signs-in): archived accounts still sign in.
     - [UAT-071](#uat-071-rate-limits-trust-a-client-sent-x-forwarded-for): X-Forwarded-For is trusted.
     - [UAT-072](#uat-072-a-reused-refresh-token-does-not-end-the-session): refresh token reuse.
     - [UAT-073](#uat-073-customers-read-the-reasons-staff-write-on-status-changes): staff reasons shown to customers.
     - [UAT-026](#uat-026-sign-in-reveals-which-emails-have-accounts): account enumeration and lockout.
     - [UAT-052](#uat-052-the-inventory-clerk-can-change-prices-once-they-enrol-mfa): the clerk can reprice.
     - [UAT-074](#uat-074-a-nul-character-in-text-input-is-a-500): a NUL character is a 500.
     - S4 items [UAT-018](#uat-018-internal-stock-settings-are-readable-anonymously) and [UAT-028](#uat-028-an-access-token-keeps-working-after-sign-out).
4. **Everyday tasks with no operation (S2).** A real shop needs these before launch:
   - Staff:
     - order search by number, phone, name or date ([UAT-043](#uat-043-staff-cannot-find-an-order-by-number-phone-name-or-date));
     - the `users` filters ([UAT-059](#uat-059-users-refuses-every-filter));
     - payments of an order ([UAT-004](#uat-004-no-payments-by-order-read));
     - the audit log ([UAT-010](#uat-010-no-query-reads-the-audit-log));
     - walk-in sales ([UAT-046](#uat-046-no-walk-in-sale-at-the-shop)).
   - Customers:
     - messages for cancelled orders, return decisions and security changes ([UAT-081](#uat-081-customers-and-staff-are-not-told-about-several-events));
     - sorting by price ([UAT-012](#uat-012-products-cannot-be-sorted-by-price-rating-or-popularity));
     - finding a guest order without the link ([UAT-013](#uat-013-a-guest-order-cannot-be-found-without-its-link));
     - contacting the store ([UAT-040](#uat-040-a-customer-cannot-contact-the-store-about-an-order));
     - closing the account or exporting their data ([UAT-032](#uat-032-a-customer-cannot-close-their-account-or-get-a-copy-of-their-data), Ghana Data Protection Act).
   - Store setup: a new store without sample products ([UAT-069](#uat-069-a-new-store-cannot-get-its-owner-without-500-sample-products)).
5. **Make the rest testable (S2).** [UAT-011](#uat-011-provider-only-flows-cannot-be-tested-locally): stand-ins for the SMS, email and image providers locally. This would unblock the 8 ⛔ journeys: delivery codes, phone verification, referral rewards and uploads.
6. **Error contract (one piece of work).** Every refusal a client branches on gets a `reason` and consistent codes, including rate limits with a wait time and double submits:
   - [UAT-082](#uat-082-ninety-kinds-of-refusal-have-no-reason-code) (the umbrella)
   - [UAT-015](#uat-015-stock-and-coupon-refusals-have-no-reason-code), [UAT-027](#uat-027-rate-limit-refusals-are-badrequest-throttlerexception-with-no-reason-or-wait-time), [UAT-056](#uat-056-coupon-and-catalogue-refusals-have-no-reason-code) (S3)
   - [UAT-005](#uat-005-updateshipmentstatusdelivered-on-a-cod-order-has-no-reason), [UAT-007](#uat-007-racing-cash-remittances-lose-without-a-reason), [UAT-030](#uat-030-duplicate-sign-up-says-user-already-exist-with-no-reason), [UAT-042](#uat-042-return-and-report-refusals-have-no-reason-code), [UAT-048](#uat-048-cashier-refusals-do-not-say-what-is-missing), [UAT-063](#uat-063-refund-quantity-refusals-have-no-reason-code), [UAT-075](#uat-075-another-customers-payment-id-answers-unauthenticated), [UAT-076](#uat-076-a-double-submitted-order-answers-cart-is-empty) (S4)
7. **Robustness and limits (S3).**
   - Queries over the cost limit: [UAT-003](#uat-003-activeshippingzones-with-weight-bands-exceeds-the-query-cost-limit), [UAT-083](#uat-083-the-margin-report-is-over-the-cost-limit-above-13-rows).
   - Unpaged orders: [UAT-009](#uat-009-userorders-has-no-paging).
   - Slow sign-in: [UAT-029](#uat-029-sign-in-takes-2-3-s-for-an-account-whose-password-was-changed).
   - Lost maintenance jobs: [UAT-065](#uat-065-maintenance-jobs-are-lost-on-a-database-pool-timeout).
   - A stuck import: [UAT-080](#uat-080-an-import-can-stay-applying-with-no-way-out).
8. **Remaining S3 bugs.**
   - [UAT-002](#uat-002-storefront-taxonomy-reads-are-public-in-some-forms-and-not-others): storefront taxonomy reads.
   - [UAT-021](#uat-021-the-example-paystack-callback-url-is-a-404): the callback URL.
   - [UAT-025](#uat-025-names-are-saved-in-lower-case): names in lower case.
   - [UAT-036](#uat-036-createorder-rejects-a-local-ghana-number-that-every-other-form-accepts): local phone numbers.
   - [UAT-050](#uat-050-deleting-a-brand-silently-unbrands-its-products): brand delete.
   - [UAT-051](#uat-051-two-switches-decide-whether-a-product-is-on-sale): two sale switches.
   - [UAT-054](#uat-054-stock-take-cost-of-variances-shows-000-when-the-cost-is-unknown): unknown cost shown as 0.00.
   - [UAT-060](#uat-060-product-reports-count-a-cancelled-paid-order-as-sold): cancelled orders counted as sold.
   - [UAT-061](#uat-061-a-town-in-a-delivery-zone-matches-that-name-in-every-region): zone town matching.
9. **Remaining S3 gaps.**
   - Shopper side:
     - cart totals ([UAT-014](#uat-014-carts-carry-no-totals));
     - related products ([UAT-016](#uat-016-no-related-products-on-a-product));
     - policy pages ([UAT-017](#uat-017-no-content-pages-for-terms-privacy-returns-or-faq));
     - resending the verification email ([UAT-031](#uat-031-the-verification-email-cannot-be-sent-again));
     - a default address ([UAT-033](#uat-033-no-default-address));
     - keeping the guest cart at sign-in ([UAT-034](#uat-034-a-guest-cart-is-lost-when-the-shopper-signs-in));
     - the promotions applied ([UAT-037](#uat-037-quotes-and-orders-do-not-name-the-promotions-applied));
     - receipts ([UAT-038](#uat-038-no-receipt-or-tax-invoice-for-an-order));
     - buy again ([UAT-039](#uat-039-no-buy-again-from-a-past-order));
     - BXGY on the product page ([UAT-053](#uat-053-buy-x-get-y-offers-are-not-shown-on-the-product-page));
     - refund visibility ([UAT-008](#uat-008-a-customer-cannot-see-the-refund-on-their-return), [UAT-023](#uat-023-a-refunded-payment-still-shows-captured-to-the-customer));
     - the silent referral disqualification ([UAT-041](#uat-041-a-referral-is-disqualified-silently-for-an-unverified-phone));
     - the failed-delivery message ([UAT-047](#uat-047-the-customer-is-not-told-about-a-failed-delivery-attempt)).
   - Staff side:
     - deleting a custom role ([UAT-001](#uat-001-custom-staff-roles-cannot-be-deleted));
     - whose order it is at the counter ([UAT-044](#uat-044-the-cashier-cannot-see-whose-order-it-is));
     - a low-stock list ([UAT-057](#uat-057-staff-cannot-see-what-is-low-on-stock-between-digests));
     - the store address ([UAT-066](#uat-066-the-store-has-no-business-address)).
10. **S4 polish**, taken when its module is next touched: docs drift (UAT-006), the raw order row from `/payment/initialize` (UAT-022), `clearCart` without a cart (UAT-035), duplicate location names (UAT-055), closures in the past (UAT-062), clearing the TIN (UAT-067), one-day exports (UAT-068), low-stock alerts with no recipient (UAT-084), transfers at inactive locations (UAT-085).

## How to record a finding

Next free ID: **UAT-136**. Add a row to the index and a section below, in the same turn as the finding. Never renumber.

- **Type:** `Bug` (does the wrong thing) · `Gap` (a real shop would offer it; no operation does) · `Dead end` (a journey or a record gets stuck: no persona can move it on) · `Performance` · `Security` · `API` (errors, contract, ergonomics a client trips over) · `Docs` · `Testability` (blocks testing, not users).
- **Severity:** `S1` blocks a core journey, loses money or data, or exposes data · `S2` a journey needs a workaround or staff intervention, or an important capability is missing · `S3` friction, a minor gap or a slow path · `S4` polish, wording, docs.
- **Status:** `Open` · `Decided: won't fix (<who>, <date>, why)` · `Fixed in <commit>` (verified by re-running the journey).
- Each section: journey ID(s), persona, steps, expected (what a real e-commerce site does), actual, evidence (request id from the console's result view, or the code location), suggested direction (optional).

## Index

| ID | Title | Type | Sev | Persona | Journey | Status |
|---|---|---|---|---|---|---|
| [UAT-001](#uat-001-custom-staff-roles-cannot-be-deleted) | Custom staff roles cannot be deleted | Gap | S3 | Owner | O-03 | Fixed in 8ac2c24 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-002](#uat-002-storefront-taxonomy-reads-are-public-in-some-forms-and-not-others) | Storefront taxonomy reads are public in some forms and not others | Bug | S3 | Guest | G-02 | Fixed in 400a1d7 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-003](#uat-003-activeshippingzones-with-weight-bands-exceeds-the-query-cost-limit) | `activeShippingZones` with weight bands exceeds the query cost limit | Performance | S3 | Guest | G-07 | Fixed in 66cb14d (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-004](#uat-004-no-payments-by-order-read) | No payments-by-order read | Gap | S2 | Manager | M-21 | Fixed in 5efe5a0 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-005](#uat-005-updateshipmentstatusdelivered-on-a-cod-order-has-no-reason) | `updateShipmentStatus(DELIVERED)` on a COD order has no reason | API | S4 | Cashier | CA-04 | Fixed in f43d158 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-006](#uat-006-documentation-drift) | Documentation drift in `FRONTEND_API_DOCUMENTATION.md` | Docs | S4 | All staff | — | Fixed in f372491 (docs review; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-007](#uat-007-racing-cash-remittances-lose-without-a-reason) | Racing cash remittances lose without a reason | API | S4 | Cashier | CA-06 | Fixed in f43d158 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-008](#uat-008-a-customer-cannot-see-the-refund-on-their-return) | A customer cannot see the refund on their return | Gap | S3 | Customer | C-25 | Fixed in 5efe5a0 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-009](#uat-009-userorders-has-no-paging) | `userOrders` has no paging | Performance | S3 | Customer | C-21 | Fixed in 8f24005 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-010](#uat-010-no-query-reads-the-audit-log) | No query reads the audit log | Gap | S2 | Owner | O-11 | Fixed in 8ac2c24 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-011](#uat-011-provider-only-flows-cannot-be-tested-locally) | Provider-only flows cannot be tested locally | Testability | S2 | All | many | Fixed in 62e085c (repro e2e; round 2: partly, SMS and email reach the dev outbox; image uploads still fail locally (UAT-103)) |
| [UAT-012](#uat-012-products-cannot-be-sorted-by-price-rating-or-popularity) | Products cannot be sorted by price, rating or popularity | Gap | S2 | Guest | G-04 | Fixed in 61851a6 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-013](#uat-013-a-guest-order-cannot-be-found-without-its-link) | A guest order cannot be found without its link | Dead end | S2 | Guest | G-10 | Fixed in 35c6bf7 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-014](#uat-014-carts-carry-no-totals) | Carts carry no totals | Gap | S3 | Guest, Customer | G-08 | Fixed in bc09145 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-015](#uat-015-stock-and-coupon-refusals-have-no-reason-code) | Stock and coupon refusals have no reason code | API | S3 | Guest, Customer | G-08, G-11 | Fixed in afb5b43 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-016](#uat-016-no-related-products-on-a-product) | No related products on a product | Gap | S3 | Guest | G-05 | Fixed in 9f95f1f (repro e2e; round 2: partly, works, but no demo product has related products) |
| [UAT-017](#uat-017-no-content-pages-for-terms-privacy-returns-or-faq) | No content pages for terms, privacy, returns or FAQ | Gap | S3 | Guest, Owner | G-13 | Fixed in df7b786 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-018](#uat-018-internal-stock-settings-are-readable-anonymously) | Internal stock settings are readable anonymously | Security | S4 | Guest | G-05 | Fixed in 9fa68c7 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-019](#uat-019-a-success-after-a-declined-attempt-is-ignored-customer-charged-order-unpaid) | A success after a declined attempt is ignored: customer charged, order unpaid | Bug | S1 | Customer | C-18 | Fixed in ecf98cb (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-020](#uat-020-verifypayment-on-a-settled-attempt-is-a-500) | `verifyPayment` on a settled attempt is a 500 | Bug | S2 | Customer, Guest | C-18 | Fixed in ecf98cb (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-021](#uat-021-the-example-paystack-callback-url-is-a-404) | The example Paystack callback URL is a 404 | Bug | S3 | Customer, Guest | C-18 | Fixed in 5efe5a0 (repro e2e; round 2: partly, fixed in code; the local PAYSTACK_CALLBACK_URL still points at the API) |
| [UAT-022](#uat-022-payment-initialize-returns-the-raw-order-row) | `POST /payment/initialize` returns the raw order row | API | S4 | Customer | C-18 | Fixed in 5efe5a0 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-023](#uat-023-a-refunded-payment-still-shows-captured-to-the-customer) | A refunded payment still shows CAPTURED to the customer | Gap | S3 | Customer | C-18 | Fixed in 5efe5a0 (repro e2e; round 2: partly, refund stays SENDING while Paystack has it pending; PROCESSED not seen before the walk ended) |
| [UAT-024](#uat-024-paystack-refunds-are-recorded-processed-while-paystack-still-has-them-pending) | Paystack refunds are recorded PROCESSED while Paystack still has them pending | Gap | S2 | Customer, Manager | C-18 | Fixed in a2e9ad2 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-025](#uat-025-names-are-saved-in-lower-case) | Names are saved in lower case | Bug | S3 | Customer | C-01, C-06 | Fixed in c584303 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-026](#uat-026-sign-in-reveals-which-emails-have-accounts) | Sign-in reveals which emails have accounts | Security | S3 | Customer | C-03, C-04 | Fixed in 3a80e15 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-027](#uat-027-rate-limit-refusals-are-badrequest-throttlerexception-with-no-reason-or-wait-time) | Rate-limit refusals are BAD_REQUEST "ThrottlerException" with no reason or wait time | API | S3 | Customer, Guest | C-01, C-04, C-07 | Fixed in 8c3a13d (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-028](#uat-028-an-access-token-keeps-working-after-sign-out) | An access token keeps working after sign-out | Security | S4 | Customer | C-03 | Fixed in fca1e58 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-029](#uat-029-sign-in-takes-2-3-s-for-an-account-whose-password-was-changed) | Sign-in takes 2-3 s for an account whose password was changed | Performance | S3 | Customer | C-03, C-06 | Closed: not reproducible (Emmanuel, 2026-12-18; sign-in after a password change was fast in the repro) |
| [UAT-030](#uat-030-duplicate-sign-up-says-user-already-exist-with-no-reason) | Duplicate sign-up says "User already exist!" with no reason | API | S4 | Customer | C-01 | Fixed in 21dc78e (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-031](#uat-031-the-verification-email-cannot-be-sent-again) | The verification email cannot be sent again | Gap | S3 | Customer | C-02 | Not a defect: `resendVerificationEmail` exists since d52eb01 (2026-11-17, rate-limited); the console had not surfaced it |
| [UAT-032](#uat-032-a-customer-cannot-close-their-account-or-get-a-copy-of-their-data) | A customer cannot close their account or get a copy of their data | Gap | S2 | Customer | C-09 | Fixed in 574393f (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-033](#uat-033-no-default-address) | No default address | Gap | S3 | Customer | C-08 | Fixed in c584303 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-034](#uat-034-a-guest-cart-is-lost-when-the-shopper-signs-in) | A guest cart is lost when the shopper signs in | Gap | S3 | Customer | C-10 | Fixed in c584303 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-035](#uat-035-clearcart-fails-for-a-customer-who-never-had-a-cart) | clearCart fails for a customer who never had a cart | Bug | S4 | Customer | C-11 | Fixed in c584303 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-036](#uat-036-createorder-rejects-a-local-ghana-number-that-every-other-form-accepts) | createOrder rejects a local Ghana number that every other form accepts | Bug | S3 | Customer | C-16 | Fixed in 7a8b45b (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-037](#uat-037-quotes-and-orders-do-not-name-the-promotions-applied) | Quotes and orders do not name the promotions applied | Gap | S3 | Customer | C-15 | Fixed in bc09145 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-038](#uat-038-no-receipt-or-tax-invoice-for-an-order) | No receipt or tax invoice for an order | Gap | S3 | Customer | C-22 | Fixed in 7f68c58 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-039](#uat-039-no-buy-again-from-a-past-order) | No "buy again" from a past order | Gap | S3 | Customer | C-21 | Fixed in 7f68c58 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-040](#uat-040-a-customer-cannot-contact-the-store-about-an-order) | A customer cannot contact the store about an order | Gap | S2 | Customer, Support | C-32 | Fixed in 1fed49d (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-041](#uat-041-a-referral-is-disqualified-silently-for-an-unverified-phone) | A referral is disqualified silently for an unverified phone | Gap | S3 | Customer | C-29, C-30 | Fixed in 35c6bf7 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-042](#uat-042-return-and-report-refusals-have-no-reason-code) | Return and report refusals have no reason code | API | S4 | Customer, Manager | C-25, C-26 | Fixed in f43d158 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-043](#uat-043-staff-cannot-find-an-order-by-number-phone-name-or-date) | Staff cannot find an order by number, phone, name or date | Gap | S2 | Cashier, Support, Manager | CA-02 | Fixed in 8f24005 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-044](#uat-044-the-cashier-cannot-see-whose-order-it-is) | The cashier cannot see whose order it is | Gap | S3 | Cashier | CA-03, CA-05 | Fixed in 8f24005 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-045](#uat-045-a-collector-can-record-receiving-their-own-cash) | A collector can record receiving their own cash | Security | S2 | Cashier | CA-06 | Fixed in 07c8e8c (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-046](#uat-046-no-walk-in-sale-at-the-shop) | No walk-in sale at the shop | Gap | S2 | Cashier | CA-08 | Fixed in 9d3d060 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-047](#uat-047-the-customer-is-not-told-about-a-failed-delivery-attempt) | The customer is not told about a failed delivery attempt | Gap | S3 | Customer, Rider | R-03 | Fixed in 35c6bf7 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-048](#uat-048-cashier-refusals-do-not-say-what-is-missing) | Cashier refusals do not say what is missing | API | S4 | Cashier | CA-03, CA-04, CA-06, CA-09 | Fixed in 21dc78e (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-049](#uat-049-deleting-a-product-wipes-its-stock-ledger-purchase-lines-and-serials) | Deleting a product wipes its stock ledger, purchase lines and serials | Bug | S1 | Manager, Inventory clerk | M-02 | Fixed in 784b834 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-050](#uat-050-deleting-a-brand-silently-unbrands-its-products) | Deleting a brand silently unbrands its products | Bug | S3 | Manager | M-01 | Fixed in 0215a31 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-051](#uat-051-two-switches-decide-whether-a-product-is-on-sale) | Two switches decide whether a product is on sale | API | S3 | Manager | M-02, M-05 | Fixed in 36f5b15 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-052](#uat-052-the-inventory-clerk-can-change-prices-once-they-enrol-mfa) | The Inventory clerk can change prices once they enrol MFA | Security | S3 | Inventory clerk | M-07 | Fixed in 6748dfb (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-053](#uat-053-buy-x-get-y-offers-are-not-shown-on-the-product-page) | Buy-X-get-Y offers are not shown on the product page | Gap | S3 | Customer, Manager | M-08 | Fixed in 9f95f1f (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-054](#uat-054-stock-take-cost-of-variances-shows-000-when-the-cost-is-unknown) | Stock-take cost of variances shows 0.00 when the cost is unknown | Bug | S3 | Manager | M-14 | Fixed in 9fa68c7 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-055](#uat-055-two-stock-locations-can-have-the-same-name) | Two stock locations can have the same name | Bug | S4 | Manager | M-12 | Fixed in 9fa68c7 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-056](#uat-056-coupon-and-catalogue-refusals-have-no-reason-code) | Coupon and catalogue refusals have no reason code | API | S3 | Customer, Manager | M-02, M-08 | Fixed in afb5b43 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-057](#uat-057-staff-cannot-see-what-is-low-on-stock-between-digests) | Staff cannot see what is low on stock between digests | Gap | S3 | Manager, Inventory clerk | M-15 | Fixed in 9fa68c7 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-058](#uat-058-a-refunded-unit-is-shipped-again) | A refunded unit is shipped again | Bug | S2 | Manager | M-20, M-24 | Fixed in 6e82134 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-059](#uat-059-users-refuses-every-filter) | `users` refuses every filter | Bug | S2 | Support, Manager | M-32, S-03 | Fixed in 8ac2c24 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-060](#uat-060-product-reports-count-a-cancelled-paid-order-as-sold) | Product reports count a cancelled paid order as sold | Bug | S3 | Manager | M-33 | Fixed in 66cb14d (repro e2e; round 2: partly, report numbers right after refunds; a cancelled paid online order now waits in PAYMENT_REVIEW (UAT-135)) |
| [UAT-061](#uat-061-a-town-in-a-delivery-zone-matches-that-name-in-every-region) | A town in a delivery zone matches that name in every region | Gap | S3 | Manager, Customer | M-29 | Fixed in 041d3d7 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-062](#uat-062-a-delivery-closure-can-be-added-for-a-past-date) | A delivery closure can be added for a past date | Bug | S4 | Manager | M-29 | Fixed in 041d3d7 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-063](#uat-063-refund-quantity-refusals-have-no-reason-code) | Refund quantity refusals have no reason code | API | S4 | Manager | M-24 | Fixed in f43d158 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-064](#uat-064-an-archived-account-still-signs-in) | An archived account still signs in | Security | S3 | Owner, Customer | O-04 | Fixed in 3a80e15 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-065](#uat-065-maintenance-jobs-are-lost-on-a-database-pool-timeout) | Maintenance jobs are lost on a database pool timeout | Performance | S3 | Owner | O-12 | Fixed in ea3958b (repro e2e; round 2: confirmed in code and the scheduler setup; a pool timeout could not be forced) |
| [UAT-066](#uat-066-the-store-has-no-business-address) | The store has no business address | Gap | S3 | Owner | O-01, O-02 | Fixed in 8ac2c24 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-067](#uat-067-a-vat-registered-store-can-clear-its-tin) | A VAT-registered store can clear its TIN | Bug | S4 | Owner | O-02 | Fixed in 8ac2c24 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-068](#uat-068-a-one-day-export-is-refused) | A one-day export is refused | API | S4 | Owner, Manager | O-10 | Fixed in 66cb14d (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-069](#uat-069-a-new-store-cannot-get-its-owner-without-500-sample-products) | A new store cannot get its Owner without 500 sample products | Gap | S2 | Owner | O-01 | Fixed in 8ac2c24 (repro e2e; round 2: confirmed in code and the backend e2e; a fresh store was not set up live) |
| [UAT-070](#uat-070-two-factor-codes-can-be-guessed-without-a-per-account-limit) | Two-factor codes can be guessed without a per-account limit | Security | S2 | Owner, Manager | X-03 | Fixed in 41c6d17 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-071](#uat-071-rate-limits-trust-a-client-sent-x-forwarded-for) | Rate limits trust a client-sent X-Forwarded-For | Security | S3 | All | X-03 | Fixed in fca1e58 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-072](#uat-072-a-reused-refresh-token-does-not-end-the-session) | A reused refresh token does not end the session | Security | S3 | Customer, staff | X-03 | Fixed in fca1e58 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-073](#uat-073-customers-read-the-reasons-staff-write-on-status-changes) | Customers read the reasons staff write on status changes | Security | S3 | Customer | X-01 | Fixed in b81b73d (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-074](#uat-074-a-nul-character-in-text-input-is-a-500) | A NUL character in text input is a 500 | Bug | S3 | All | X-04 | Fixed in e13e66e (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-075](#uat-075-another-customers-payment-id-answers-unauthenticated) | Another customer’s payment id answers UNAUTHENTICATED | API | S4 | Customer | X-02 | Fixed in f43d158 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-076](#uat-076-a-double-submitted-order-answers-cart-is-empty) | A double-submitted order answers "Cart is empty" | API | S4 | Customer | X-06 | Fixed in 7a8b45b (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-077](#uat-077-a-refund-with-an-unknown-outcome-stays-sending-forever) | A refund with an unknown outcome stays SENDING forever | Dead end | S2 | Manager, Owner, Customer | X-07 | Fixed in a2e9ad2 (repro e2e; round 2: the refund queue and settleRefund work; a lost provider answer could not be forced) |
| [UAT-078](#uat-078-a-returned-shipment-or-a-refund-of-undelivered-units-leaves-the-order-in-fulfilment-forever) | A returned shipment, or a refund of undelivered units, leaves the order in fulfilment forever | Dead end | S2 | Manager, Customer | X-07 | Fixed in 6e82134 (repro e2e; round 2: partly, units freed and order cancel restocks; the order then waits IN_FULFILMENT without guidance (UAT-106)) |
| [UAT-079](#uat-079-nobody-is-told-to-send-the-refund-of-a-late-payment) | Nobody is told to send the refund of a late payment | Gap | S3 | Manager, Customer | X-07 | Fixed in 5efe5a0 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-080](#uat-080-an-import-can-stay-applying-with-no-way-out) | An import can stay APPLYING with no way out | Dead end | S3 | Owner, Manager, Inventory clerk | X-07 | Fixed in ea3958b (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-081](#uat-081-customers-and-staff-are-not-told-about-several-events) | Customers and staff are not told about several events | Gap | S2 | Customer, Manager, Owner | X-10 | Fixed in 35c6bf7 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-082](#uat-082-ninety-kinds-of-refusal-have-no-reason-code) | Ninety kinds of refusal have no reason code | API | S3 | All | X-09 | Fixed in 21dc78e (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-083](#uat-083-the-margin-report-is-over-the-cost-limit-above-13-rows) | The margin report is over the cost limit above 13 rows | API | S3 | Owner, Manager | X-08 | Fixed in 66cb14d (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-084](#uat-084-low-stock-alerts-are-used-up-when-nobody-can-receive-them) | Low-stock alerts are used up when nobody can receive them | Bug | S4 | Owner, Inventory clerk | X-07 | Fixed in 9fa68c7 (repro e2e; round 2: confirmed in code; the digest runs 06-21 UTC) |
| [UAT-085](#uat-085-a-transfer-can-dispatch-to-or-from-a-deactivated-location) | A transfer can dispatch to or from a deactivated location | Bug | S4 | Inventory clerk | X-07 | Fixed in 9fa68c7 (repro e2e; round 2: journey re-run ✅ 2026-12-19) |
| [UAT-086](#uat-086-demo-customers-have-addresses-but-no-default-address) | Demo customers have addresses but no default address | Bug | S4 | Customer | C12-A | Fixed in 5d1e151 (repro tests; merged-tree full e2e 1325/1325, 2026-12-21) |
| [UAT-087](#uat-087-paymentpaymentmethod-is-a-free-string-with-mixed-values) | `Payment.paymentMethod` is a free string with mixed values | API | S4 | Manager, Cashier | M-21, CA-03 | Fixed in 9ac3a45 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23) |
| [UAT-088](#uat-088-orderpayments-answers-an-empty-list-for-an-unknown-order) | `orderPayments` answers an empty list for an unknown order | API | S4 | Cashier, Support, Manager | M-21 | Fixed in 9ac3a45 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23) |
| [UAT-089](#uat-089-closemyaccount-declares-its-required-password-optional) | `closeMyAccount` declares its required password optional | API | S4 | Customer | C-35 | Fixed in f0a4cc6 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23) |
| [UAT-090](#uat-090-a-double-submitted-walk-in-sale-is-recorded-twice) | A double-submitted walk-in sale is recorded twice | Bug | S2 | Cashier | CA-10 | Fixed in 4c95bce (repro tests; merged-tree full e2e 1325/1325, 2026-12-21) |
| [UAT-091](#uat-091-a-momo-reference-is-accepted-again-in-another-case-or-with-spaces) | A MoMo reference is accepted again in another case or with spaces | Security | S2 | Cashier | CA-10 | Fixed in 4c95bce (repro tests; merged-tree full e2e 1325/1325, 2026-12-21) |
| [UAT-092](#uat-092-a-walk-in-sale-cannot-be-returned-or-voided) | A walk-in sale cannot be returned or voided | Dead end | S3 | Manager, Cashier | CA-10 | Fixed in 95b177a (repro tests; merged-tree full e2e 2026-12-22) |
| [UAT-093](#uat-093-cash-handed-back-at-the-counter-never-leaves-the-till) | Cash handed back at the counter never leaves the till | Bug | S2 | Cashier, Manager | CA-06, CA-07 | Fixed in 9fd54d8 (repro tests; merged-tree full e2e 1325/1325, 2026-12-21) |
| [UAT-094](#uat-094-the-receipt-of-a-phone-sale-has-no-imei-or-warranty) | The receipt of a phone sale has no IMEI or warranty | Gap | S3 | Cashier, Customer | CA-10 | Fixed in 95b177a (repro tests; merged-tree full e2e 2026-12-22) |
| [UAT-095](#uat-095-staff-cannot-find-a-product-by-sku-or-barcode-or-a-customer-by-a-local-phone-or-full-name) | Staff cannot find a product by SKU or barcode, or a customer by a local phone or full name | Gap | S3 | Cashier, Support, Manager | CA-10, S-03, M-32 | Fixed in 0f3b6df (repro tests; merged-tree full e2e 2026-12-22) |
| [UAT-096](#uat-096-counter-sale-refusals-speak-in-shipment-terms-and-the-vat-split-is-one-pesewa-off) | Counter-sale refusals speak in shipment terms, and the VAT split is one pesewa off | API | S4 | Cashier | CA-10 | Fixed in 526f91f (repro tests; merged-tree full e2e 1370/1370, 2026-12-23) |
| [UAT-097](#uat-097-nobody-on-the-staff-side-is-told-about-a-failed-delivery) | Nobody on the staff side is told about a failed delivery | Gap | S3 | Manager, Support | R-03 | Fixed in 70cfd47 (repro tests; merged-tree full e2e 2026-12-22) |
| [UAT-098](#uat-098-riders-keep-every-past-customers-address-and-phone-and-cannot-see-the-cash-they-hold) | Riders keep every past customer's address and phone, and cannot see the cash they hold | Security | S3 | Rider | R-01 | Fixed in a37d9f6 (repro tests; merged-tree full e2e 2026-12-22) |
| [UAT-099](#uat-099-field-level-refusals-carry-the-reason-only-inside-originalerror) | Field-level refusals carry the reason only inside `originalError` | API | S3 | All | CA-09, C-21, X-09 | Fixed in 4a87612 (field refusal extensions restored in `formatError`, P11-C.2); production-mode tests 85fff28 (repro tests; e2e partial-refunds + stock-ledger 40/40, 2026-12-23) |
| [UAT-100](#uat-100-receipts-show-no-store-address-and-no-credit-note-after-a-refund) | Receipts show no store address and no credit note after a refund | Gap | S4 | Cashier, Customer | CA-10 | Fixed in 95b177a (repro tests; merged-tree full e2e 2026-12-22) |
| [UAT-101](#uat-101-a-counter-pickup-is-announced-as-delivered) | A counter pickup is announced as "delivered" | Gap | S4 | Customer, Cashier | CA-03 | Fixed in bccb2ed (repro tests; merged-tree full e2e 2026-12-22) |
| [UAT-102](#uat-102-customer-emails-are-signed-emma-commerce-not-the-store) | Customer emails are signed "Emma Commerce", not the store | Gap | S4 | Customer | S-04, CA-10 | Fixed in bccb2ed (repro tests; merged-tree full e2e 2026-12-22) |
| [UAT-103](#uat-103-image-upload-fails-locally-with-503-instead-of-using-the-dev-stub) | Image upload fails locally with 503 instead of using the dev stub | Testability | S4 | Manager, Customer | M-03, C-25, C-26 | Fixed in 5d1e151 (repro tests; merged-tree full e2e 1325/1325, 2026-12-21) |
| [UAT-104](#uat-104-the-inventory-clerk-cannot-create-any-product) | The Inventory clerk cannot create any product | Gap | S4 | Inventory clerk | M-03 | Fixed in 3783fdb (D3: stays with Owner and Manager, documented in the roles table and permission catalogue; 2026-12-22) |
| [UAT-105](#uat-105-the-inventory-clerk-cannot-receive-or-inspect-returns) | The Inventory clerk cannot receive or inspect returns | Gap | S4 | Inventory clerk | M-24 | Fixed in 3783fdb (repro tests; merged-tree full e2e 2026-12-22) |
| [UAT-106](#uat-106-staff-mark-a-delivery-failed-without-a-reason-a-returned-shipment-leaves-the-order-waiting) | Staff mark a delivery failed without a reason; a returned shipment leaves the order waiting | Bug | S4 | Manager | M-20 | Fixed in 70cfd47 (repro tests; merged-tree full e2e 2026-12-22) |
| [UAT-107](#uat-107-relatedproductsfirst-100-is-refused-without-a-reason) | `relatedProducts(first: 100)` is refused without a reason | API | S4 | Guest, Manager | M-35 | Fixed in 4a87612 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23) |
| [UAT-108](#uat-108-zone-towns-are-shown-to-staff-lower-cased) | Zone towns are shown to staff lower-cased | Gap | S4 | Manager | M-29 | Fixed in 4a87612 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23) |
| [UAT-109](#uat-109-the-staff-order-view-shows-refunds-without-method-or-note) | The staff order view shows refunds without method or note | Gap | S4 | Manager, Support | M-24 | Fixed in 526f91f (repro tests; merged-tree full e2e 1370/1370, 2026-12-23) |
| [UAT-110](#uat-110-a-product-created-below-its-low-stock-threshold-never-raises-an-alert) | A product created below its low-stock threshold never raises an alert | Bug | S4 | Inventory clerk, Manager | M-15 | Fixed in 4a87612 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23) |
| [UAT-111](#uat-111-the-inventory-clerk-cannot-read-the-stock-take-variance-report) | The Inventory clerk cannot read the stock-take variance report | Gap | S4 | Inventory clerk | M-15 | Fixed in 3783fdb (D3: stays with Owner and Manager, documented in the roles table and permission catalogue; 2026-12-22) |
| [UAT-112](#uat-112-an-empty-cart-checkout-quote-shows-the-users-internal-id) | An empty-cart checkout quote shows the user's internal id | Security | S4 | Customer | M-35 | Fixed in 526f91f (repro tests; merged-tree full e2e 1370/1370, 2026-12-23) |
| [UAT-113](#uat-113-cart-and-checkout-take-about-1-s-under-concurrent-load) | Cart and checkout take about 1 s under concurrent load | Performance | S4 | Customer | M-33 | Open: watch item (P11-A.3 recheck: peak3x thresholds failed on the shared dev host and the old baseline was equally slow there; re-run on a dedicated host) |
| [UAT-114](#uat-114-a-guest-without-an-email-cannot-pay-online) | A guest without an email cannot pay online | Bug | S2 | Guest | G-09 | Fixed in e2750b5 (repro tests; merged-tree full e2e 1325/1325, 2026-12-21) |
| [UAT-115](#uat-115-the-verification-email-has-no-link-only-a-raw-token) | The verification email has no link, only a raw token | Gap | S3 | Customer | C-02 | Fixed in bccb2ed (repro tests; merged-tree full e2e 2026-12-22) |
| [UAT-116](#uat-116-per-ip-limits-on-guest-checkout-and-account-emails-are-too-tight-for-a-shared-network) | Per-IP limits on guest checkout and account emails are too tight for a shared network | Gap | S3 | Guest, Customer | G-16, C-02, C-04 | Fixed in e3b5acf (repro tests; merged-tree full e2e 2026-12-22) |
| [UAT-117](#uat-117-a-manager-can-multiply-the-cash-value-of-every-customers-points) | A Manager can multiply the cash value of every customer's points | Security | S3 | Manager, Owner | O-09 | Fixed in 3783fdb (repro tests; merged-tree full e2e 2026-12-22) |
| [UAT-118](#uat-118-nobody-can-reset-a-staff-members-two-factor-after-a-lost-phone) | Nobody can reset a staff member's two-factor after a lost phone | Dead end | S3 | Owner, Manager | O-05 | Fixed in a5d82fd (repro tests; merged-tree full e2e 2026-12-22) |
| [UAT-119](#uat-119-paystack-keys-are-saved-without-checking-them-and-the-callback-may-be-any-http-url) | Paystack keys are saved without checking them, and the callback may be any http URL | Gap | S3 | Owner | O-07 | Fixed in 38b1e93 (repro tests; merged-tree full e2e 2026-12-22) |
| [UAT-120](#uat-120-the-audit-trail-has-no-sign-ins-and-is-hard-to-search) | The audit trail has no sign-ins and is hard to search | Gap | S4 | Owner | O-13 | Fixed in 9981db8 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23) |
| [UAT-121](#uat-121-saves-that-change-nothing-are-recorded-in-the-audit-trail) | Saves that change nothing are recorded in the audit trail | Bug | S4 | Owner | O-13 | Fixed in 9981db8 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23) |
| [UAT-122](#uat-122-two-staff-roles-can-have-the-same-name) | Two staff roles can have the same name | Bug | S4 | Owner | O-03 | Fixed in 3783fdb (repro tests; merged-tree full e2e 2026-12-22) |
| [UAT-123](#uat-123-owner-only-permissions-can-go-in-a-custom-role-without-two-factor) | "Owner only" permissions can go in a custom role without two-factor | Security | S4 | Owner | O-03 | Fixed in 3783fdb (repro tests; merged-tree full e2e 2026-12-22) |
| [UAT-124](#uat-124-old-failed-jobs-cannot-be-cleared-and-the-owner-is-not-told-about-new-ones) | Old failed jobs cannot be cleared, and the Owner is not told about new ones | Gap | S4 | Owner | O-12 | Fixed in 3228e36 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23) |
| [UAT-125](#uat-125-the-stores-support-phone-refuses-the-local-ghana-form) | The store's support phone refuses the local Ghana form | API | S4 | Owner | O-02 | Fixed in 3228e36 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23) |
| [UAT-126](#uat-126-starting-a-real-store-is-not-documented-end-to-end) | Starting a real store is not documented end to end | Docs | S4 | Owner | O-01 | Fixed in 3228e36 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23) |
| [UAT-127](#uat-127-a-signed-out-refresh-token-sent-again-ends-every-session-of-the-account) | A signed-out refresh token sent again ends every session of the account | Bug | S3 | Customer, staff | X-03 | Fixed in 64b99ac (repro tests; merged-tree full e2e 1325/1325, 2026-12-21) |
| [UAT-128](#uat-128-vieworder-with-an-unknown-id-answers-internal_server_error) | `viewOrder` with an unknown id answers INTERNAL_SERVER_ERROR | Bug | S3 | All staff | X-09 | Fixed in 526f91f (repro tests; merged-tree full e2e 1370/1370, 2026-12-23) |
| [UAT-129](#uat-129-brand-names-are-unique-only-as-typed-and-stored-untrimmed) | Brand names are unique only as typed, and stored untrimmed | Bug | S3 | Manager | X-04 | Fixed in 4a87612 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23) |
| [UAT-130](#uat-130-anyone-can-lock-any-account-staff-included-out-of-sign-in) | Anyone can lock any account, staff included, out of sign-in | Security | S3 | All | X-03 | Fixed in 64b99ac (repro tests; merged-tree full e2e 1325/1325, 2026-12-21) |
| [UAT-131](#uat-131-no-notice-when-an-accounts-password-or-second-factor-is-locked) | No notice when an account's password or second factor is locked | Gap | S4 | Customer, staff | X-10 | Fixed in 64b99ac (repro tests; merged-tree full e2e 1325/1325, 2026-12-21) |
| [UAT-132](#uat-132-refreshtoken-timed-out-and-answered-500-under-light-load) | `refreshToken` timed out and answered 500 under light load | Performance | S4 | All | X-08 | Fixed in 64b99ac (repro tests; merged-tree full e2e 1325/1325, 2026-12-21) |
| [UAT-133](#uat-133-password-operations-take-1-3-seconds) | Password operations take 1-3 seconds | Performance | S4 | All | X-08 | Fixed in 1e03652 (cost 12 kept; `changePassword` 2 bcrypt operations; threadpool sized to the CPUs: 8 parallel hashes 910 → 582 ms on 16 CPUs; unit tests; e2e auth + user-account 44/44, 2026-12-23) |
| [UAT-134](#uat-134-every-expected-refusal-is-logged-twice-at-error-level) | Every expected refusal is logged twice at error level | Gap | S4 | Operations | X-09 | Fixed in a03527d (repro tests; merged-tree full e2e 1370/1370, 2026-12-23) |
| [UAT-135](#uat-135-a-customer-whose-payment-arrives-after-cancellation-is-not-told-it-will-be-refunded) | A customer whose payment arrives after cancellation is not told it will be refunded | Gap | S3 | Customer | C-18, X-07 | Fixed in 86d9e56 (repro tests; merged-tree full e2e 2026-12-22) |

## Findings

### UAT-001 Custom staff roles cannot be deleted
- **Journey:** O-03 · **Persona:** Owner · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 8ac2c24 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** create a custom role, then try to remove it.
- **Expected:** a `deleteStaffRole` for a role no one holds (audited), so test or obsolete roles can be cleaned up.
- **Actual:** no operation (`createStaffRole`, `updateStaffRole` exist); each console e2e run of the staff screens leaves a `CONSOLE_C9A_<n>` role behind.
- **Evidence:** schema.

### UAT-002 Storefront taxonomy reads are public in some forms and not others
- **Journey:** G-02 · **Persona:** Guest · **Type:** Bug · **Severity:** S3 · **Status:** Fixed in 400a1d7 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** call `tags`, `tag`, `subCategories`, `subCategory`, `category(id)` and `categories`, `categoryBySlug`, `subCategoryBySlug`, `brands`, `brand`, `brandBySlug` anonymously.
- **Expected:** one rule for storefront taxonomy (all public, as the slug forms are).
- **Actual:** the first group gives `UNAUTHENTICATED`, the second answers. The docs say tags are for signed-in users, so that part may be intended, but `category(id)` needing sign-in while `categories` and `categoryBySlug` are public looks accidental.
- **Evidence:** request `87c0bf87-d06d-4050-89fd-f2171f51f841` (subCategories), `681c449a-3833-4d91-9d2a-0d0b2eede98e` (category).

### UAT-003 `activeShippingZones` with weight bands exceeds the query cost limit
- **Journey:** G-07 · **Persona:** Guest · **Type:** Performance · **Severity:** S3 · **Status:** Fixed in 66cb14d (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** one query with `areas`, `rateRules { … weightBands { … } }` for the three seeded zones.
- **Expected:** a storefront reads a zone's delivery prices in one request.
- **Actual:** estimated cost 5551 > 3000, refused. The console splits weight bands into a second query; more areas make it worse.
- **Suggested direction:** list size hints for these small nested lists.
- **Evidence:** request `abe0f06c-6891-4a8c-9d52-f4a8a24500f5`; still refused 2026-12-15 (cost 3431, request `d6ead14c-4416-4e4f-81e5-a6a57df7e570`, G-07).

### UAT-004 No payments-by-order read
- **Journey:** M-21 · **Persona:** Manager, Support · **Type:** Gap · **Severity:** S2 · **Status:** Fixed in 5efe5a0 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Expected:** staff see an order's payment attempts on the order (`Order.payments` for staff, or `payments(orderId)`).
- **Actual:** no field or query; the console filters `getUserPayment(userId)` client-side, which needs `payment.view` and cannot show a guest order's payments at all.
- **Evidence:** schema.

### UAT-005 `updateShipmentStatus(DELIVERED)` on a COD order has no reason
- **Journey:** CA-04 · **Persona:** Cashier · **Type:** API · **Severity:** S4 · **Status:** Fixed in f43d158 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** move a COD order's shipment to DELIVERED.
- **Expected:** `BAD_REQUEST` with `extensions.reason` (e.g. `COD_PAYMENT_REQUIRED`) like the other fulfilment refusals.
- **Actual:** `BAD_REQUEST` with a message only.
- **Evidence:** `src/order/shipments.service.ts` near line 173.

### UAT-006 Documentation drift
- **Type:** Docs · **Severity:** S4 · **Status:** Fixed in f372491 (docs review; round 2: journey re-run ✅ 2026-12-19)
- `viewOrder` and `deleteOrder` headers still say "ADMIN, SUPER_ADMIN only"; the policies are `order.view` and `order.manage`.
- The role table in 2.24 is out of date: the Inventory clerk holds 14 permissions, not 6 (also `catalog.export`, `inventory.import`, `inventory.transfer`, `inventory.alerts`, `purchasing.view`, `purchasing.receive`, `order.fulfil`, `order.view`; `order.view` for the clerk comes from migration `20261124000000_order_state_machines` and is documented nowhere); Support holds 6 (also `content.view`); the Manager holds 42, also lacking `payment.settings.manage`, `store.features.manage` and probably `delivery.ride`.
- `setShippingZoneCashOnDelivery` needs `payment.settings.manage` and step-up (Owner); the delivery-zone section does not say so.
- `Order.user` needs `user.view`, so Support and Cashier see only `userId` on orders; worth a line in 2.11.
- 2.12 still calls `getUserPayment`, `payments`, `softDeletePayment`, `restorePayment` "ADMIN only"; the policies are `payment.view` / `payment.manage`. `Payment.paymentMethod` holds the channel (`card`, `mobile_money`, `cash`, `CASH_ON_DELIVERY`), undocumented. `Order.refunds` uses its own status enum (PENDING/REFUNDED), so FAILED refunds do not show there.

### UAT-007 Racing cash remittances lose without a reason
- **Journey:** CA-06 · **Persona:** Cashier · **Type:** API · **Severity:** S4 · **Status:** Fixed in f43d158 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Expected:** the loser of two remittances for the same collections gets `CONFLICT` + `COLLECTION_ALREADY_REMITTED`, as on the normal path.
- **Actual:** `CONFLICT` without `reason` (read in `src/payment/cash/cash.service.ts` near line 97, not exercised).

### UAT-008 A customer cannot see the refund on their return
- **Journey:** C-25 · **Persona:** Customer · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 5efe5a0 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Expected:** the return shows its refund (amount, status, when), as shops show "refund issued" on the return.
- **Actual:** `CustomerReturn` has no refund; it is visible only through `Order.refunds`.
- **C-25 (2026-12-15):** return of 1 cable on #10165 refunded GHS 59.00 (cash, PROCESSED): `myReturns` shows REFUNDED and the lines only; `order.refunds` shows the amount with `reasonLabel` "Returned items" but nothing links it to the return. Requests `4f3aee96-180b-4c54-8599-2b74e80e1597` (myReturns), `049200bf-d558-43b0-b346-6c9983c017be` (order refunds).

### UAT-009 `userOrders` has no paging
- **Journey:** C-21 · **Persona:** Customer · **Type:** Performance · **Severity:** S3 · **Status:** Fixed in 8f24005 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Expected:** order history pages like the other lists.
- **Actual:** `userOrders` returns every order at once; slows down and grows without bound for regular customers.

### UAT-010 No query reads the audit log
- **Journey:** O-11 · **Persona:** Owner · **Type:** Gap · **Severity:** S2 · **Status:** Fixed in 8ac2c24 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Expected:** staff with a suitable permission list audit entries (entity, action, actor, time, details), so an Owner can answer "who changed this price / refunded this order".
- **Actual:** many mutations write `AuditLog` rows, but no query returns them.

### UAT-011 Provider-only flows cannot be tested locally
- **Journeys:** C-02, C-04, C-05, C-07, C-18, C-30, G-09, G-10, R-02 · **Persona:** all · **Type:** Testability · **Severity:** S2 · **Status:** Fixed in 62e085c (repro e2e; round 2: partly, SMS and email reach the dev outbox; image uploads still fail locally (UAT-103))
- **Expected:** every journey can be walked end to end on a developer machine (a dev-only SMS/email outbox readable by staff or a script, and an upload stub), with production unchanged.
- **Actual:** blocked until a provider is configured:

| Blocked | Why | Operations |
|---|---|---|
| Phone verification | SMS (Hubtel) not configured; the code is never visible | `requestPhoneVerification`, `verifyPhone` |
| Guest checkout | Needs a verified guest phone (SMS) | `requestGuestPhoneVerification`, `verifyGuestPhone`, `createGuestOrder`, `POST /payment/guest/initialize`, `verifyGuestPayment` |
| Delivery codes | The code reaches the customer only by SMS, and without an SMS provider none is issued (`completeMyDelivery` → `DELIVERY_CODE_NOT_ISSUED`, R-02 `8f8bf8ab-d83a-482c-a522-9c0de5566e4b`); staff can override | `completeMyDelivery`, `completeDelivery` with a code |
| Email verification and password reset | Links go out by email (Resend) | `verifyEmail`, `resetPassword` |
| Online payments | Need Paystack test keys (`setPaystackConfig`) and `PAYSTACK_CALLBACK_URL` at the console's `/payment/callback`; webhooks cannot reach localhost; seeded `DEMO-…` references do not exist at Paystack | `POST /payment/initialize`, `verifyPayment` |
| Social sign-in | Needs a real Google/Facebook token for the configured app | `signInWithGoogle`, `signInWithFacebook` |
| Image uploads | Cloudinary not reachable with the local credentials | `POST /upload/*`, review and return photos |
| Referral reward | The reward needs the referee's phone verified (SMS). With Paystack test keys the first order can complete (C-30: #10166 paid by card, COMPLETED, referral DISQUALIFIED `PHONE_NOT_VERIFIED`), so only the REWARDED path stays blocked | `settleOrder` → Referral REWARDED |

### UAT-012 Products cannot be sorted by price, rating or popularity
- **Journey:** G-04 · **Persona:** Guest, Customer · **Type:** Gap · **Severity:** S2 · **Status:** Fixed in 61851a6 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** `products(sortArgs: { sortBy })` on any listing or search.
- **Expected:** "Price: low to high / high to low", "Top rated" and "Best selling" (or "Popular"), the sorts every shop offers on a listing.
- **Actual:** `ProductSortField` has only CREATED_AT, NAME, RELEVANCE, UPDATED_AT. A shopper on a budget cannot order phones by price; `Product.rating` exists but cannot be sorted on.
- **Suggested direction:** PRICE (on the lowest active variant price, the value the price filter already uses) and RATING in the search adapter's keyset cursor; popularity from the analytics rollups.
- **Evidence:** schema 2026-12-15.

### UAT-013 A guest order cannot be found without its link
- **Journey:** G-10 · **Persona:** Guest, Support · **Type:** Dead end · **Severity:** S2 · **Status:** Fixed in 35c6bf7 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** place a guest order; lose the SMS/email with the `guest-order#token=` link; try to see the order or pay for it later.
- **Expected:** a "track your order" form (order number + the phone or email used), or staff can resend the link.
- **Actual:** `guestOrder(orderAccessToken)` is the only way in, and no operation resends the link (the schema has no guest lookup, CLAUDE.md: "No guest tracking lookup"). An unpaid online guest order then expires with nobody able to finish paying; a paid one can be tracked only by phoning the shop, whose staff cannot send the link either.
- **Suggested direction:** `requestGuestOrderLink(orderNumber, phone)` that re-sends the link by SMS to the verified phone (no enumeration: same answer whether found or not), and a staff "resend guest link" on the order.

### UAT-014 Carts carry no totals
- **Journey:** G-08 (and C-11) · **Persona:** Guest, Customer · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in bc09145 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** `guestCart` / `cart`.
- **Expected:** a cart page shows each line's price after promotions and the subtotal and savings, before the shopper picks delivery.
- **Actual:** `Cart`/`GuestCart` items have only `quantity`, `originalPrice` and the variant (whose `discountedPrice` ignores cart-level promotions, e.g. the extra cart DISCOUNT of -1349.91 in the evidence). The only priced view is the checkout quote, which needs a fulfilment choice: the console asks for a PICKUP quote with a made-up pickup point to show a cart summary.
- **Evidence:** request `d99235bf-141d-4e36-b7ec-47d047e00018` (PICKUP quote used as a cart summary).
- **Suggested direction:** a `Cart.summary` (the engine without delivery: lines, adjustments, subtotal, discount, tax).

### UAT-015 Stock and coupon refusals have no reason code
- **Journey:** G-08, G-11, C-15 · **Persona:** Guest, Customer · **Type:** API · **Severity:** S3 · **Status:** Fixed in afb5b43 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** add more units than available; quote with an unknown coupon.
- **Expected:** a `reason` a client can branch on (e.g. `INSUFFICIENT_STOCK` with the available quantity; `COUPON_NOT_FOUND`), like the delivery and COD refusals.
- **Actual:** `BAD_REQUEST` "Cannot add 15 of "Samsung Galaxy S24" (EE-GALAXY-S24-1) to cart; only 8 in stock" without reason (the 15 counts the 2 already in the cart, which the user did not type); unknown coupon is `NOT_FOUND` "Coupon code "NOPE123" not found" without reason, so a client cannot tell it from a missing cart.
- **Also:** an expired coupon ("This coupon has expired") and a used-up one ("This coupon has reached its usage limit") are `BAD_REQUEST` without reason, while the account-only refusal has `COUPON_NEEDS_ACCOUNT`. A code pasted with spaces (`" CONSOLE50 "`) is "not found" although lower case works: the code is upper-cased but not trimmed.
- **Evidence:** requests `fdaa52b9-9a63-40bd-ad7b-36fdf153790f` (stock), `ad77ad83-11eb-4ce3-b2f6-1e39aa27429b` (unknown), `7e8a24bb-d670-44c0-bf1a-4665cae6edaf` (expired), `86e4e28a-6e68-433e-8cf0-440180a6f416` (used up), `52a72416-f83c-4aa2-b562-02386294cc2d` (spaces). More cases go here from X-09. Signed-in customer (C-15, 2026-12-15): `checkoutQuote` with XMAS2025 `dcd42783-1fe6-4387-a237-53314b5ab522`, SAVE50 `30644add-91e2-4b09-bac2-9f830287b2d9`, CONSOLE50 below its minimum spend `64f2dbee-6e32-457b-9eed-970701ef6ae8`, STUDENT15 outside its group `2ef24453-d6ad-4475-ae78-fd5b310ca2c8`: all `BAD_REQUEST` without reason; `validateCouponCode` the same.

### UAT-016 No related products on a product
- **Journey:** G-05 · **Persona:** Guest, Customer · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 9f95f1f (repro e2e; round 2: partly, works, but no demo product has related products)
- **Expected:** "You may also like" / "Frequently bought together" / accessories for a product (staff-curated or rule-based), a standard product-page block and a main cross-sell lever (a phone page offering its case and charger).
- **Actual:** `Product` has no related, accessory or recommendation field; a storefront can only show the same category's products.

### UAT-017 No content pages for terms, privacy, returns or FAQ
- **Journey:** G-13 · **Persona:** Guest, Owner · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in df7b786 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Expected:** the Owner publishes and edits Terms, Privacy (Data Protection Act), Returns, Delivery, FAQ and About pages, reachable by path.
- **Actual:** content has collections, banners, homepage sections and redirects only; `resolvePath('/terms')` etc. give null. The only free text is a homepage RICH_TEXT section, so policy text has to live in frontend code and changes need a deploy.
- **Suggested direction:** a `ContentPage` (slug/path, title, markdown via the RICH_TEXT rules, schedule), read publicly by path.

### UAT-018 Internal stock settings are readable anonymously
- **Journey:** G-05 · **Persona:** Guest · **Type:** Security · **Severity:** S4 · **Status:** Fixed in 9fa68c7 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** anonymously select `Variant.lowStockThreshold`, `Product.totalStock`, `trackSerials`, `serialFormat` on a public product.
- **Expected:** staff-only, like `onHand`, `reserved`, `stockLevels` and `costPrice` (which are refused).
- **Actual:** returned (e.g. `lowStockThreshold: 3`, `totalStock: 18`). Low impact (`Variant.available` is public by design), but the reorder threshold is store-internal.
- **Evidence:** request `cc824749-d9b0-4eba-bb20-402f39668dd5`.

### UAT-019 A success after a declined attempt is ignored: customer charged, order unpaid
- **Journey:** C-18 · **Persona:** Customer · **Type:** Bug · **Severity:** S1 · **Status:** Fixed in ecf98cb (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** customer order (pickup, ONLINE, CARD), `POST /payment/initialize`, on Paystack's test checkout pick "Declined"; `verifyPayment` → attempt FAILED (correct). On the same Paystack page click "Retry with test details" and pay with "Success" (same reference). Call `verifyPayment` again (the webhook takes the same path).
- **Expected:** Paystack captured the money on that reference, so the attempt moves to CAPTURED and the order to CONFIRMED (or, at least, the payment is flagged for review/refund).
- **Actual:** the attempt stays FAILED, the order stays PLACED/unpaid and will expire after `UNPAID_ORDER_EXPIRY_HOURS` (1 h) while the customer has paid; `verifyPayment` returns a 500 (UAT-020). The sweep only checks open attempts, so nothing catches it until the next day's provider diff (if that reports it). Paystack's checkout offers the retry on the same reference to every declined customer, so this is a normal path, not an edge case.
- **Evidence:** order #10158 (`cmxof2vos000eik4d9wc63u4f`), request `06ea858c-5b4a-4573-a0c6-37a41607a896`. Webhook path confirmed with a tunnel (2026-12-15): order #10162 declined, `verifyPayment` → FAILED, retry with Success; Paystack's `charge.success` webhook arrived (request `cb7ac81c-6ef3-4fab-9fb0-6119fff98f8f`), the worker logged "Webhook processed" and the order stayed PLACED / payment FAILED: no warning, no review flag, and the event counts as processed, so it is never retried.
- **Outcome (2026-12-15 10:00 UTC):** the hourly `orders.expire-abandoned` run cancelled 2 unpaid orders. #10158 is now EXPIRED ("Unpaid order expired") with `paymentStatus` CANCELLED (the attempt in `getMyPayments` still FAILED) and no refund recorded, although Paystack holds the customer's GHS 59.00 (request `fd11348e-df87-4b76-8941-7bb8f78c150c`). Its goods went back on sale and nothing tells staff that money must be returned.
- **When it happens:** a decline alone sends no webhook and leaves the attempt PENDING, so a retry within minutes settles normally (#10161). The attempt must be FAILED first: by `verifyPayment` (a storefront checking the payment, or the customer reloading the callback) or by `payments.sweep` once the attempt is 15 minutes old; a customer who comes back to the Paystack page after that and retries is charged for an unpaid order. Likely cause: `PaymentRepository.settleAttempt` returns non-open attempts unchanged and its conditional update moves only PENDING/CANCELLED attempts; a FAILED attempt needs a FAILED → CAPTURED path (the transition table and the late-payment rules decide whether it confirms or goes to review).

### UAT-020 `verifyPayment` on a settled attempt is a 500
- **Journey:** C-18 · **Persona:** Customer, Guest · **Type:** Bug · **Severity:** S2 · **Status:** Fixed in ecf98cb (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** pay an order (mobile money, Paystack test), `verifyPayment(reference)` → CAPTURED, order CONFIRMED. Call `verifyPayment` with the same reference again (a reload of the payment callback page does exactly this). Same with a FAILED attempt.
- **Expected:** the docs: "Verifying an attempt that is already `COMPLETED` or `FAILED` returns it unchanged (safe to repeat)".
- **Actual:** `INTERNAL_SERVER_ERROR` "Cannot return null for non-nullable field Payment.order." A customer who reloads the confirmation page sees an error after paying.
- **Evidence:** order #10159 (repeat call), request `06ea858c-5b4a-4573-a0c6-37a41607a896` (FAILED attempt). Likely cause: the already-settled path of `settleAttempt` returns the record without the order relation (`WITH_ORDER` is only on the update path).

### UAT-021 The example Paystack callback URL is a 404
- **Journey:** C-18 · **Persona:** Customer, Guest · **Type:** Bug · **Severity:** S3 · **Status:** Fixed in 5efe5a0 (repro e2e; round 2: partly, fixed in code; the local PAYSTACK_CALLBACK_URL still points at the API)
- **Steps:** set the Paystack test key with `.env.example`'s `PAYSTACK_CALLBACK_URL=http://localhost:3000/payment/callback`; pay on Paystack.
- **Expected:** Paystack sends the customer back to a page that verifies the payment and shows the order (the storefront's callback page).
- **Actual:** the customer lands on the API, which has no such route: a JSON 404 page. The payment is only settled later by the webhook or the 15-minute sweep. The callback should default to `FRONTEND_URL` + a documented path (and the per-store config should say the same).
- **Evidence:** orders #10157, #10159 (browser on `localhost:3000/payment/callback?trxref=…&reference=…` → 404).

### UAT-022 `POST /payment/initialize` returns the raw order row
- **Journey:** C-18 · **Persona:** Customer · **Type:** API · **Severity:** S4 · **Status:** Fixed in 5efe5a0 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** `POST /payment/initialize` for an online order.
- **Expected:** the authorization URL, reference and a documented payment shape (money as `{ amount: "59.00", currency }`).
- **Actual:** the response embeds the whole database order row, internal columns included (`stockLocationId`, `codPhone`, `deleted`, …), and the amount as `"59"`. Internal fields leak to the customer and the shape follows the table, not the API.
- **Evidence:** order #10157 initialize response (2026-12-15 08:02 UTC).

### UAT-023 A refunded payment still shows CAPTURED to the customer
- **Journey:** C-18 · **Persona:** Customer · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 5efe5a0 (repro e2e; round 2: partly, refund stays SENDING while Paystack has it pending; PROCESSED not seen before the walk ended)
- **Steps:** staff refund an online order fully through Paystack (two `refundOrder` calls, GHS 20 + 39; both PROCESSED with a Paystack reference); the customer reads `getMyPayments`.
- **Expected:** the payment shows it was refunded (status or refunded amount), like `Order.paymentStatus` does (REFUNDED).
- **Actual:** `getMyPayments` still says `status: CAPTURED`, amount 59.00, no refund. Related: UAT-008 (no refund on the customer's return).
- **Evidence:** order #10159, request `4eed7b73-5f4b-4fe4-b00b-4f33a73d2483`.

### UAT-024 Paystack refunds are recorded PROCESSED while Paystack still has them pending
- **Journey:** C-18 · **Persona:** Customer, Manager · **Type:** Gap · **Severity:** S2 · **Status:** Fixed in a2e9ad2 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** Manager `refundOrder` on a paid Paystack order (full GHS 59), with the webhook URL reachable (tunnel).
- **Expected:** the refund stays SENDING/pending until Paystack confirms it (`refund.processed`), and a `refund.failed` moves it to FAILED for staff to act on; the customer is told "Refund sent" only once it is sent.
- **Actual:** `refundOrder` returns PROCESSED as soon as Paystack accepts the request (`PaystackAdapter.refund` returns the refund id; the status is never read), the PaymentIntent moves to REFUNDED and the customer gets "Refund sent" at once. Paystack's `refund.pending` webhook a second later is "stored without processing (not a settling or dispute event)", and so would be `refund.processed` / `refund.failed`. A refund Paystack later fails is never noticed: the books say refunded, the customer has no money and was told it was sent.
- **Evidence:** order #10160, refund `cmxoggp66002eik4dzodaoyv1` (Paystack refund 19642845), webhook request `5286c700-ff43-47bb-8ba9-30054a136f85`; Paystack's `refund.processed` for the same refund arrived 17 minutes later (09:01 UTC), also stored without processing.

### UAT-025 Names are saved in lower case
- **Journey:** C-01, C-06 · **Persona:** Customer · **Type:** Bug · **Severity:** S3 · **Status:** Fixed in c584303 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** `signUp` with name "UAT Customer", then `updateMyProfile` with "UAT Customer Renamed"; read `userProfile`.
- **Expected:** The name as typed ("UAT Customer"): it is shown in emails, SMS, order contact and the account page.
- **Actual:** Stored and returned as "uat customer" / "uat customer renamed". Proper names ("Kwame Mensah", "McDonald") lose their capitals everywhere they are shown.
- **Evidence:** sign-up `e255629c-aad6-4f0a-93ef-30312996bc66`, profile `9d9d0ba9-e8e8-4d34-9592-ae7825cbad26`, update `0e437f19-acb2-422c-b0ac-2cd92704037a`.

### UAT-026 Sign-in reveals which emails have accounts
- **Journey:** C-03, C-04 · **Persona:** Customer · **Type:** Security · **Severity:** S3 · **Status:** Fixed in 3a80e15 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** `signIn` with a wrong password for an existing account and for an unknown email, twice each; `forgotPassword` for both.
- **Expected:** Both answers alike in content and time (compare against a dummy hash when the user does not exist), and repeated failures on one account slow or lock that account.
- **Actual:** Same message, but a wrong password takes 320-720 ms (bcrypt runs) and an unknown email 11-35 ms; `forgotPassword` 162 ms vs 20 ms. The only brake is 5 auth calls per minute per IP (shared by sign-up, sign-in, forgot-password, reset and phone codes), so guessing one account's password from many IPs is not slowed. (`signUp` also answers CONFLICT for a taken email, so enumeration is possible there too; the timing leak matters once that is addressed.)
- **Evidence:** wrong `666e422c-386a-41a6-b191-9b2fb5f102c3`, `75263228-25c0-46ef-a2b5-9eb4da67d5a3`, `b16e3cc7-b3f8-4067-ace5-983e0906b2a6`; unknown `56a090a4-dcf3-44a0-914c-ec61382d3745`, `378c1c40-a203-4173-8a9a-ccc485c4f0be`, `3cc35c8c-8ca1-4c51-b585-9f0379da77c2`; forgotPassword `7c0003e0-6595-4773-b6c7-f808531d711c` / `e145f956-8a6c-4b58-9a2b-abd53fb1316d`.
- **Correction (C11-U.8, 2026-12-15):** there is a per-account lockout: the 6th wrong password is refused with "Account is temporarily locked … Try again in 900 seconds", and so is the right one then (`2f3cbe5e-5772-4658-9008-68bcaa221012`, `5c081c5b-6d93-4d2a-bd51-86b904acbfb8`). That message appears only for existing accounts (another way to enumerate them), and anyone can lock a customer out for 15 minutes with 5 wrong passwords. The per-IP limit can be sidestepped (UAT-071).

### UAT-027 Rate-limit refusals are BAD_REQUEST "ThrottlerException" with no reason or wait time
- **Journey:** C-01, C-04, C-07 · **Persona:** Customer, Guest · **Type:** API · **Severity:** S3 · **Status:** Fixed in 8c3a13d (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** Six auth calls within a minute from one IP (e.g. five sign-up attempts with a weak password, then the real one; or two sign-in typos then forgot-password); six wrong phone codes.
- **Expected:** A distinct code/reason (e.g. `TOO_MANY_REQUESTS` / `RATE_LIMITED`) and the seconds to wait, so the page can say "try again in 40 s"; HTTP 429 for REST.
- **Actual:** `BAD_REQUEST` with the message "ThrottlerException: Too Many Requests" (a class name), no reason, no retry time. A customer who mistypes the password a few times and then asks for a reset link is refused with that text. Sign-up, sign-in and forgot-password share one 5-per-minute bucket per IP, which shared networks (offices, campuses, mobile carrier NAT) hit easily.
- **Evidence:** sign-up `da4b75ad-60e2-462a-8919-24ba2e8fc108`, sign-in after forgotPassword `ed51fc40-898a-42bf-beba-caf9250def67`, verifyPhone `ea24dcc3-40c3-4f26-b5e9-d49e954eb252`.

### UAT-028 An access token keeps working after sign-out
- **Journey:** C-03 · **Persona:** Customer · **Type:** Security · **Severity:** S4 · **Status:** Fixed in fca1e58 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** `signOut` with the refresh token, then call `userProfile` with the access token of that session.
- **Expected:** Sign-out ends the session at once (the session id `sid` is in the token, so it can be checked as step-up does), or the docs say the access token lives on for up to an hour.
- **Actual:** The refresh token is revoked (correct) but the access token still answers `userProfile`. On a shared computer the next person keeps the account for up to an hour.
- **Evidence:** sign-out `3d4ea48d-7d57-4440-86ec-20dcadd43ecd`, then `60919086-1ee4-4645-a040-41ef18edc5fe` (200 with data).
- **Also (C11-U.8):** changing the password revokes the other sessions' refresh tokens (`a5ac5492-a400-4870-998f-361fd39d77e4`) but their access tokens keep working (`68427f49-cc49-4ce8-a525-097c2e09a1e5`), so a stolen session survives the password change for up to an hour.

### UAT-029 Sign-in takes 2-3 s for an account whose password was changed
- **Journey:** C-03, C-06 · **Persona:** Customer · **Type:** Performance · **Severity:** S3 · **Status:** Closed: not reproducible (Emmanuel, 2026-12-18; sign-in after a password change was fast in the repro)
- **Steps:** Sign up, sign in (0.47 s), `changeUserPassword` (1.8 s), sign in again several times.
- **Expected:** About the same as any sign-in (a demo customer: 0.14-0.6 s).
- **Actual:** Every sign-in of that account takes 1.5-3.1 s on the server (`SLOW REQUEST` warnings), against 0.47 s before the change. Both hashes use bcrypt cost 12 (`BcryptService`), so the cause is not obvious; worth profiling the sign-in path for this account.
- **Evidence:** sign-ins `a5c20697-95cc-44aa-ba8a-6c2670205faa` (1.5 s), `6339dfa1-617e-4dc0-8be9-02fe4dd233f4` (2.1 s), `9abed310-6e63-4ca4-a314-b22c00ac34b8` (2.9 s); changeUserPassword `f8bd6d0f-609c-49b6-9f13-f43b84d77efa`.

### UAT-030 Duplicate sign-up says "User already exist!" with no reason
- **Journey:** C-01 · **Persona:** Customer · **Type:** API · **Severity:** S4 · **Status:** Fixed in 21dc78e (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** `signUp` with an email that has an account (any case).
- **Expected:** `CONFLICT` with a reason (`EMAIL_IN_USE`) and a sentence the page can show ("An account with this email already exists: sign in or reset your password").
- **Actual:** `CONFLICT` "User already exist!", no reason.
- **Evidence:** `bc09a787-6f6d-4670-8039-e146ae6b8c3d`.

### UAT-031 The verification email cannot be sent again
- **Journey:** C-02 · **Persona:** Customer · **Type:** Gap · **Severity:** S3 · **Status:** Not a defect: `resendVerificationEmail` exists since d52eb01 (2026-11-17, rate-limited); the console had not surfaced it
- **Steps:** Sign up; the verification email is lost, expired or never arrived.
- **Expected:** A "resend verification email" operation (rate-limited).
- **Actual:** No such operation (only `verifyEmail(token)`); the account stays `emailVerified: false` with no way out but support. (The email itself cannot be read locally: UAT-011.)
- **Evidence:** schema: `verifyEmail` is the only email-verification operation.

### UAT-032 A customer cannot close their account or get a copy of their data
- **Journey:** C-09 · **Persona:** Customer · **Type:** Gap · **Severity:** S2 · **Status:** Fixed in 574393f (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** As a customer, look for a way to delete or close the account, or download what the store holds about you.
- **Expected:** Self-service close/delete (with what is kept for tax and orders explained) and a data export, as the Ghana Data Protection Act 2012 gives data subjects rights of access and erasure.
- **Actual:** None: `removeUser`/`archiveUser` need `user.manage`; exports are staff-only. A customer must ask support, and staff have no documented process for it either.
- **Evidence:** auth matrix: `Mutation removeUser permission: user.manage`, `Mutation archiveUser permission: user.manage`.

### UAT-033 No default address
- **Journey:** C-08 · **Persona:** Customer · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in c584303 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** Add two addresses; look for a way to mark one as default for checkout.
- **Expected:** A default (or last-used) address the checkout can preselect.
- **Actual:** `Address` has no `isDefault` and no operation sets one; the page must ask every time or guess.
- **Evidence:** schema `type Address`.

### UAT-034 A guest cart is lost when the shopper signs in
- **Journey:** C-10 · **Persona:** Customer · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in c584303 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** As a guest add an item (`createGuestCart`, `addToGuestCart`), then sign in (or sign up) and read `cart`.
- **Expected:** The guest items are merged into the account cart (common: "items you added before signing in"), e.g. by passing the guest cart token to `signIn`/`signUp` or a `mergeGuestCart` mutation.
- **Actual:** No operation takes the guest cart into the account; the account cart does not have the item. The shopper must add everything again.
- **Evidence:** guest cart `a22cf60b-eccf-4cdd-afef-4a53706d8b7b`, account cart `6da87112-ac28-4c1d-a2fd-1c6120d31a79`.

### UAT-035 clearCart fails for a customer who never had a cart
- **Journey:** C-11 · **Persona:** Customer · **Type:** Bug · **Severity:** S4 · **Status:** Fixed in c584303 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** New account, `clearCart` before adding anything.
- **Expected:** Success (an empty cart).
- **Actual:** `NOT_FOUND` "Cart for user "<id>" not found" (the message also shows the user id).
- **Evidence:** `78fe1441-e561-4779-8edf-774018791875`.

### UAT-036 createOrder rejects a local Ghana number that every other form accepts
- **Journey:** C-16 · **Persona:** Customer · **Type:** Bug · **Severity:** S3 · **Status:** Fixed in 7a8b45b (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** Place an order with `contactPhone: "0240009911"`.
- **Expected:** Accepted and stored as +233240009911, like `updateMyProfile`, `createAddress` and phone verification do.
- **Actual:** `BAD_USER_INPUT` "contactPhone must be a valid phone number"; only the +233 form passes. A customer typing their number the usual way cannot place the order.
- **Evidence:** `f65667d7-3331-4136-af1e-f9b42bfa410a`, `f19f599f-c6cc-4e95-8dfa-2813f28c9d7f` (local form refused); `a24930b1-7264-49c1-9cda-f00bdc9dcb18` (+233 form placed #10163).

### UAT-037 Quotes and orders do not name the promotions applied
- **Journey:** C-15 · **Persona:** Customer · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in bc09145 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** Quote a cart with automatic promotions (3 cables: buy 2 get 1; power bank tiers; Black Friday on a phone) and read the placed order's adjustments.
- **Expected:** Each discount labelled with the promotion's name ("Buy 2 chargers or cables, get 1 free"), so the basket, the order page and the receipt can explain it.
- **Actual:** `QuoteAdjustment` / `QuoteOrderAdjustment` / `OrderAdjustment` carry `type`, `code` (null for automatic ones), `amount`, `sourceId`; `promotion(id)` needs `promotion.manage`. The customer sees "DISCOUNT -59.00" with no name. (`validateCouponCode` does return the promotion name for coupons; `Variant.appliedPromotion` names it on product pages.)
- **Evidence:** quotes `e0e720f3-df01-4dfa-8b01-a1bcc44d1dc8`, `274432be-b728-45b3-af84-ece49196fcb1`; order #10163 `a24930b1-7264-49c1-9cda-f00bdc9dcb18`.

### UAT-038 No receipt or tax invoice for an order
- **Journey:** C-22 · **Persona:** Customer · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 7f68c58 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** after #10165 completed, look for a receipt or invoice to download or print.
- **Expected:** a receipt or VAT invoice per order (store name and TIN, order number, date, lines with VAT, totals, payment method), downloadable as a PDF or at least readable as a document, as Ghanaian shops issue for VAT-registered sales.
- **Actual:** no operation or field returns one. A client has the order confirmation email (`order.placed`), `Order` itself (lines with net and tax, `taxTotal`) and the store's `legalName`/`tin` in `StoreSettings`, and would have to assemble the document itself; nothing numbers or stores an issued invoice.
- **Evidence:** `schema.gql` has no invoice or receipt type for orders (only purchase-order and stock receipts); order detail request `50d014ff-fbef-471a-acf7-ac134c9cd2df`.

### UAT-039 No "buy again" from a past order
- **Journey:** C-21 · **Persona:** Customer · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 7f68c58 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Expected:** "buy again" puts a past order's still-available items back in the cart in one step, reporting the ones no longer sold or out of stock.
- **Actual:** no operation; a client must call `addToCart` per line and handle each refusal itself.

### UAT-040 A customer cannot contact the store about an order
- **Journey:** C-32 · **Persona:** Customer, Support · **Type:** Gap · **Severity:** S2 · **Status:** Fixed in 1fed49d (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Expected:** a customer can send a question or complaint about an order (or in general) and read the store's reply, tied to the order; Support staff see the open conversations.
- **Actual:** no contact, ticket or message operation exists. The store's public `supportEmail`/`supportPhone` are the only route, outside the system, with nothing linking a message to the order or recording the answer. The Support role has review and Q&A moderation but nothing to answer customers with.

### UAT-041 A referral is disqualified silently for an unverified phone
- **Journeys:** C-29, C-30 · **Persona:** Customer · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 35c6bf7 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** sign up with kwabena's referral code, never verify the phone, place and complete a first order (#10166, Paystack card, pickup).
- **Expected:** the new customer is told before their first order that the reward needs a verified phone, and both sides can see what happened to the referral and why.
- **Actual:** the referral becomes DISQUALIFIED `PHONE_NOT_VERIFIED` at completion, for good (verifying the phone afterwards does not help). The referee's `myReferrals` shows only `referredBy: "Kwabena"` (no status or condition); the referrer sees `status: DISQUALIFIED` without the reason; only staff (`customerReferrals`) see `disqualifiedReason`. Nothing in `applyReferralCode`, `signUp` or `checkoutQuote` mentions the condition.
- **Evidence:** requests `643224f9-39e1-4a2f-b462-1d7eb49226f7` (referee), `9eb5e922-c416-40cb-af8e-b4e80513446e` (referrer), `6941c54f-db61-4663-b076-46013777fb92` (staff).

### UAT-042 Return and report refusals have no reason code
- **Journeys:** C-25, C-26 · **Persona:** Customer, Manager · **Type:** API · **Severity:** S4 · **Status:** Fixed in f43d158 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Expected:** a `reason` a client can branch on, as `RETURN_QUANTITY_EXCEEDED`, `REVIEW_ALREADY_EXISTS` and `ALREADY_REPORTED` already have.
- **Actual:** `BAD_REQUEST` with a message only for: a return line with reason OTHER and no note (`c1754978-9870-4f1e-92c1-50629c70b716`), an exchange without the wanted variant (`a1d10988-ea20-4d54-a633-f66a89af478f`), receiving more units than returned (`ec7c7fd5-67e2-4ffa-9017-8d58c80463ab`), restock + write-off not adding up (`65ddf15f-5707-4b7f-937c-bec7eb20b1d3`), reporting your own review (`9dbba9c9-a520-4447-8a8e-239cfa8b3e97`); a second refund of a refunded return is `CONFLICT` without reason (`1fc5bebf-0da6-4b72-9efd-b7fd692c54c3`).

### UAT-043 Staff cannot find an order by number, phone, name or date
- **Journey:** CA-02 · **Persona:** Cashier, Support, Manager · **Type:** Gap · **Severity:** S2 · **Status:** Fixed in 8f24005 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** a customer at the counter says "order 10170" or gives their phone number.
- **Expected:** staff search orders by order number, customer phone, name or email and filter by date, fulfilment type and payment method.
- **Actual:** `orders(first, after, status)` filters by status only, newest first, at most 100 a page; `viewOrder(id)` needs the internal id. Staff page through the list until they spot the number. (`serialUnitLookup` finds an order by serial; nothing finds one by its number.)
- **Evidence:** `73bc91be-4335-42f4-b7c6-2e14df4914db` (8 CONFIRMED orders listed, no search argument), `6f64da3f-c0c0-4d22-aeda-495f206fddb1` (first 101 refused).

### UAT-044 The cashier cannot see whose order it is
- **Journeys:** CA-03, CA-05 · **Persona:** Cashier · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 8f24005 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** as the Cashier, `viewOrder` for adwoa's pickup order #10170.
- **Expected:** the name of the person the goods are for (the pickup point asks customers to "bring your order number and a photo ID"), with the phone.
- **Actual:** `contactName` is null on signed-in customers' orders (it is set only for guests) and `Order.user` needs `user.view`, so the Cashier sees the phone number alone and cannot check the ID against a name. For deliveries the address snapshot carries a recipient name; pickups have none.
- **Evidence:** `ae746070-f679-4c6f-8a2b-b6615aba9c26` (`contactName: null`), `f08e8d02-011e-4a87-aa04-804d50a90c1e` (`Order.user` FORBIDDEN).

### UAT-045 A collector can record receiving their own cash
- **Journey:** CA-06 · **Persona:** Cashier · **Type:** Security · **Severity:** S2 · **Status:** Fixed in 07c8e8c (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** the Cashier takes GHS 59.00 at the counter for #10170 (`recordCodPayment` with themselves as the collector, as the API asks for counter cash), then `recordCashRemittance` with `riderId` = their own id for that collection.
- **Expected:** the person who collected the cash cannot also confirm handing it in (separation of duties); a remittance needs a different receiver, so a shortfall is always confirmed by someone else.
- **Actual:** accepted: remittance `cmxojgtp200dqik4dela75pcc` has `riderId` = `receivedById`. With a note the same person could book a short remittance for their own cash. The counter cash also shows the Cashier as a "rider" with outstanding cash in `codCashReport`. Remittances are immutable, so this test record stays.
- **Evidence:** `ec85b88f-fa3f-409a-8ea6-cec62921eea2` (own unremitted collections), `0ea59efb-e833-4785-802e-f947d6f3e021` (self remittance).

### UAT-046 No walk-in sale at the shop
- **Journey:** CA-08 · **Persona:** Cashier · **Type:** Gap · **Severity:** S2 · **Status:** Fixed in 9d3d060 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Expected:** a cashier sells to a customer standing in the shop (scan or pick products, take cash or MoMo, stock leaves the shop's location, a receipt), or at least places an order on a customer's behalf.
- **Actual:** no staff order creation exists; `createOrder` is the customer's own checkout. A walk-in customer must create an account (or a guest cart, which needs an SMS code), order for pickup and wait while the cashier ships it to themselves: four shipment calls and `recordCodPayment`. Shop stock sold over the counter can only be taken off with a manual adjustment, which loses the sale.

### UAT-047 The customer is not told about a failed delivery attempt
- **Journey:** R-03 · **Persona:** Customer, Rider · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 35c6bf7 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** rider1 starts #10169, `failMyDelivery` ("customer not reachable"), starts it again.
- **Expected:** the customer gets an SMS/in-app message that the rider could not deliver, why, and what happens next (another attempt, call the store).
- **Actual:** tracking shows FAILED_DELIVERY without the reason; the feed shows "Out for delivery" twice and nothing in between; no SMS or email is sent for FAILED_DELIVERY.
- **Evidence:** `bdac616a-d5b1-45d2-8609-3ae44f945eee` (tracking), `a8c3de62-f8a7-4473-8724-0daa4a455a3b` (feed), `a6f700c6-609a-4b8f-be6c-8ceb8f9421c1` (failMyDelivery).

### UAT-048 Cashier refusals do not say what is missing
- **Journeys:** CA-03, CA-04, CA-06, CA-09 · **Persona:** Cashier · **Type:** API · **Severity:** S4 · **Status:** Fixed in 21dc78e (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Expected:** a `reason` on every refusal, and a FORBIDDEN that names the permission missing, as `OVERRIDE_NOT_ALLOWED` does.
- **Actual:** "Forbidden resource" with no reason for `refundOrder`, `adminCancelOrder`, `setStoreFeature`, `staffMembers`, `adjustVariantStock`, `serialUnits` (`9e5f2640-5d5a-40ab-9a24-51d653421972` and others); `CONFLICT` without reason for cash recorded too early ("cash can only be recorded for a IN_FULFILMENT order", `6eca75ba-3c74-4dce-a7b1-d63c50191a1a`) and twice (`4ac2e7d0-838f-44c3-9c5b-f290609ee245`); `BAD_REQUEST` without reason for too many serials (`8f4c97a2-5b15-4fe8-8aba-fbc5c829862c`), another rider's collection (`716618d8-72f1-45b8-9d41-6aef0b02c646`) and a report period ending before it starts (`cc14db92-59ec-4946-b29b-f56c749344a7`).

### UAT-049 Deleting a product wipes its stock ledger, purchase lines and serials
- **Journey:** M-02 · **Persona:** Manager, Inventory clerk · **Type:** Bug · **Severity:** S1 · **Status:** Fixed in 784b834 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** UAT kettle `cmxok2xob00msik4djmwbztkn` (17 units on hand, RECEIPT movements); `permanentlyDeleteProduct` as the Manager (the Inventory clerk may too: `catalog.product.write`, no step-up).
- **Expected:** a product with stock, stock history, purchase orders, serials or lots cannot be deleted, only archived (as stock locations with history: "deactivate it instead"); deleting stays for drafts created by mistake.
- **Actual:** deleted. `checkProductDependencies` (`src/products/products.service.ts:371`) counts only cart and order items. Every relation to `Variant` cascades (`StockMovement`, `StockLevel`, `Lot`, `SerialUnit`, `CostChange`, `PriceChange`, `PurchaseOrderLine`, `StockTransferLine`, `StockTakeLine`, `PriceListEntry`), so the append-only ledger and cost history go with it, purchase orders and transfers lose lines (their totals change) and the units on hand vanish without a movement. `stockMovements(productId)` returns 0 afterwards (`72ce9591-a607-428b-8164-eff841da8470`). Not undoable.
- **Suggested direction:** refuse (CONFLICT + reason) when any stock, ledger, purchasing, transfer, serial or lot row exists; restrict the FKs; consider step-up and Owner/Manager only.

### UAT-050 Deleting a brand silently unbrands its products
- **Journey:** M-01 · **Persona:** Manager · **Type:** Bug · **Severity:** S3 · **Status:** Fixed in 0215a31 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** `deleteBrand` on UAT Brand 344317, which the UAT kettle used.
- **Expected:** like `removeCategory`: CONFLICT while products use it.
- **Actual:** deleted (`src/brand/brand.service.ts:74`); `Product.brand` has no `onDelete`, so the products' `brandId` became null and they left every brand filter and facet. Categories refuse the same delete.

### UAT-051 Two switches decide whether a product is on sale
- **Journeys:** M-02, M-05 · **Persona:** Manager · **Type:** API · **Severity:** S3 · **Status:** Fixed in 36f5b15 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Expected:** one visible state (draft, published, archived) per product.
- **Actual:** a product is public only when `status` is PUBLISHED **and** `isActive` is true. `updateProduct(status: PUBLISHED)` alone leaves it hidden; `archiveProduct` sets `isActive` false and leaves the status PUBLISHED; `status: ARCHIVED` with `isActive` true is also hidden. `publishedAt` stayed null after publishing. Staff must learn the combination; the admin list cannot say "why is this not on the shop".

### UAT-052 The Inventory clerk can change prices once they enrol MFA
- **Journey:** M-07 · **Persona:** Inventory clerk · **Type:** Security · **Severity:** S3 · **Status:** Fixed in 6748dfb (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** clerk `updateVariant(basePrice)`.
- **Expected:** price changes need a pricing permission the clerk does not hold, as promotions (`promotion.manage`), taxes (`tax.manage`) and price lists (`pricelist.manage`) do, and as price imports (`catalog.import`) do.
- **Actual:** refused only with `STEP_UP_REQUIRED` (`96da5d5e-5d15-41ae-84cc-2fad569b121d`): the permission is `catalog.product.write`, which the clerk holds. `startMfaEnrollment` is open to any signed-in account, so a clerk who enrols can step up and reprice any variant (`updateVariant`, `updateProduct` taxability). Not tried end to end, to leave the demo clerk's account unchanged.

### UAT-053 Buy-X-get-Y offers are not shown on the product page
- **Journey:** M-08 · **Persona:** Customer, Manager · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 9f95f1f (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** UAT "buy 2 get 1 free" on the White kettle; product page anonymously; then a cart of 3.
- **Expected:** the product page says "buy 2, get 1 free" (and tiered "buy 5, save 10%") so customers know to add more.
- **Actual:** `appliedPromotion`/`discountedPrice` show only the simple percentage offer on Black; White shows nothing (`52bcf174-38d1-4fd9-a97d-f29d3bb47c94`). The offer appears only in the cart quote (`fb6a3da0-857e-46ed-b444-798ff1897658`). No operation lists the live offers of a product.

### UAT-054 Stock-take cost of variances shows 0.00 when the cost is unknown
- **Journey:** M-14 · **Persona:** Manager · **Type:** Bug · **Severity:** S3 · **Status:** Fixed in 9fa68c7 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** stock-take at UAT Warehouse 583686: Black −1, White +1; neither variant had a cost yet (`costPrice` null).
- **Expected:** cost values null (or reported apart as unknown), as `marginReport` and `inventoryValuation` treat unknown cost.
- **Actual:** `netVarianceCostValue` "0.00" (`2da83698-01ba-4033-a299-7c86c9fd1133`): a loss of unknown cost reads as costing nothing.

### UAT-055 Two stock locations can have the same name
- **Journey:** M-12 · **Persona:** Manager · **Type:** Bug · **Severity:** S4 · **Status:** Fixed in 9fa68c7 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Actual:** a second "UAT Warehouse 583686" was accepted (`1df66dff-d433-49fd-a00c-846428f8ba31`; deleted afterwards). Suppliers, taxes, price lists and categories refuse duplicates; stock reports and transfer screens show locations by name.

### UAT-056 Coupon and catalogue refusals have no reason code
- **Journeys:** M-02, M-08 · **Persona:** Customer, Manager · **Type:** API · **Severity:** S3 · **Status:** Fixed in afb5b43 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Expected:** a `reason` a storefront can turn into its own message, as `PROMOTION_LIMIT_REACHED` does at `createOrder`.
- **Actual:** at `checkoutQuote` an unknown coupon is `NOT_FOUND` (`540c0c04-5abd-477f-afc7-15779fb58272`), a used-up coupon `BAD_REQUEST` "This coupon has reached its usage limit" (`d34d87e4-e99d-479a-b638-4eae8adddc12`) and spend below the minimum `BAD_REQUEST` "Order total must be at least 300 to use this coupon" (`09e91a53-0457-44fd-bb45-7b1f647e00dd`), all without a reason. Product attribute refusals (missing required attribute, value not allowed, wrong type, duplicate variant options) are `BAD_REQUEST` without a reason or the attribute key as a field; REST refusals (imports, exports) are "Forbidden resource" only.

### UAT-057 Staff cannot see what is low on stock between digests
- **Journey:** M-15 · **Persona:** Manager, Inventory clerk · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 9fa68c7 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** threshold 27 on the UAT Black kettle, then −3 LOST (29 → 26) at 10:33 UTC.
- **Expected:** a low-stock list in the admin (variants at or below their threshold, per location), besides the email.
- **Actual:** no query lists low stock or the pending `LowStockAlert`s; staff learn of it only from the email digest (every 3 h, 06:00–21:00 UTC), and not at all when email is not configured.

### UAT-058 A refunded unit is shipped again
- **Journeys:** M-20, M-24 · **Persona:** Manager · **Type:** Bug · **Severity:** S2 · **Status:** Fixed in 6e82134 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** paid pickup order #10178 (Black ×2, White ×1). Ship one Black and deliver it. Refund the White line (`refundOrder`, 1 unit, PROCESSED, GHS 252.00, `21cc6e79-d9a0-4a18-8b10-9d3a0b5c6c3a`). Then `createShipment` with no items.
- **Expected:** the new shipment holds the remaining Black only; a refunded unit is not shipped (or staff are warned and must name it).
- **Actual:** the shipment holds Black ×1 **and White ×1** (`343fc882-7784-455a-bf6d-1a9c20fc8a1f`), and it went on to DELIVERED: the customer got the White kettle and its money back. `unshippedQuantities` in `src/order/shipment-allocation.ts` subtracts shipped units only, never refunded ones, while order completion already counts refunded units as done. The `ShipmentItem_within_order` trigger checks the ordered quantity only.

### UAT-059 `users` refuses every filter
- **Journeys:** M-32, S-03 · **Persona:** Support, Manager · **Type:** Bug · **Severity:** S2 · **Status:** Fixed in 8ac2c24 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** `users(filter: { first: 3, email: "adwoa" })`, then the same with `name`, `phoneNumber` or `isActive`.
- **Expected:** the customers matching, as the schema documents ("partial match, case-insensitive" for email and name, exact phone).
- **Actual:** `BAD_USER_INPUT` "property email should not exist" (`2922d884-12e4-42ad-8d04-9495f0396940`), "property name should not exist" (`ff626608-4e41-484f-8fe2-6eb4e0b8bf1f`), "property phoneNumber should not exist" (`1996809d-01a3-493f-9d82-42f9e2fb1928`), "property isActive should not exist" (`7d78ddec-bce5-458b-b552-3dd5536cfd3f`). The fields of `src/users/dto/user-paginate.args.ts` have `@Field` but no class-validator decorator, so the whitelisting `ValidationPipe` rejects them. Support can find a customer only by their exact email (`userByEmail`, whose `orders` then lists their orders); a caller who gives a phone number or name cannot be found (see also UAT-043).

### UAT-060 Product reports count a cancelled paid order as sold
- **Journey:** M-33 · **Persona:** Manager · **Type:** Bug · **Severity:** S3 · **Status:** Fixed in 66cb14d (repro e2e; round 2: partly, report numbers right after refunds; a cancelled paid online order now waits in PAYMENT_REVIEW (UAT-135))
- **Steps:** on 2026-12-15, UAT kettle orders: #10178 (Black ×2, White ×1; White refunded by line, one Black returned and refunded) and #10179 (Black ×1, paid, then cancelled by the Manager: PENDING `ORDER_CANCELLED` refund sent with `processPendingRefund`, GHS 129.60). `topProducts` and `marginReport` for that day.
- **Expected:** the kettle shows 4 units sold, 3 refunded, net GHS 129.60 (the one Black kept).
- **Actual:** `topProducts` (`1ffc3185-b387-4082-bfc9-e4523a789a7b`): 4 sold, 2 refunded, refunds 381.60, **net 259.20**. The cancellation refund has no `RefundLine`s, so the rollups leave it out of every product and category and report it as `marginReport.unallocatedRefunds` (247.60 that day, `8259b593-860b-4c40-92b5-69de0a05b739`). Every paid order cancelled before dispatch overstates its products' net sales and margin. The store totals (`salesReport`, `dashboardSummary`) are right.

### UAT-061 A town in a delivery zone matches that name in every region
- **Journey:** M-29 · **Persona:** Manager, Customer · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 041d3d7 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** a zone with the town "Uatville 512583"; one customer address in that town in GREATER_ACCRA, one in UPPER_EAST.
- **Expected:** a zone can say which region its town is in, so same-named towns in different regions (common in Ghana) get their own zone and fee.
- **Actual:** an area with region and town is refused ("A zone area is a region alone, a town alone, or a town with an area", `49308534-1d4c-4100-b6f4-83acab2411ab`), and the UPPER_EAST address is quoted the Accra zone's fee (`c9b7a63f-654c-479c-8302-e09d1253fa90`). A town entry wins over a region entry, so it also overrides the correct region's zone. Areas within a town are likewise not tied to a region.

### UAT-062 A delivery closure can be added for a past date
- **Journey:** M-29 · **Persona:** Manager · **Type:** Bug · **Severity:** S4 · **Status:** Fixed in 041d3d7 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** `addDeliveryClosure(zoneId, { date: "2026-01-01" })` on 2026-12-15.
- **Expected:** `BAD_REQUEST`, as a slot or closure in the past has no effect.
- **Actual:** accepted (`4e1dedb6-2994-48e8-9c65-a99e01bac371`); the zone's closure list collects dead dates.

### UAT-063 Refund quantity refusals have no reason code
- **Journey:** M-24 · **Persona:** Manager · **Type:** API · **Severity:** S4 · **Status:** Fixed in f43d158 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Expected:** a `reason` such as `REFUND_QUANTITY_EXCEEDED`, as returns have `RETURN_QUANTITY_EXCEEDED`.
- **Actual:** refunding 2 units of a 1-unit line, or a line already refunded, is `CONFLICT` "Order line … has 1 of 1 units left to refund; 2 requested" with no reason (`c2798764-ca0d-4bbf-a96f-233931d55984`, `c7436b21-bfb8-471b-9d10-3741deeef528`); an amount above what is left is the same.

### UAT-064 An archived account still signs in
- **Journey:** O-04 · **Persona:** Owner, Customer · **Type:** Security · **Severity:** S3 · **Status:** Fixed in 3a80e15 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** the Owner creates a UAT account, archives it (`archiveUser`), then it signs in with its password; the same with two-factor enrolled.
- **Expected:** `signIn` refuses an inactive account with a reason (`ACCOUNT_INACTIVE`) and gives nothing away beyond that.
- **Actual:** without two-factor `signIn` returns tokens (`8c15150d-49cc-41e3-aed7-df7bd9d744ca`) that every call then refuses as `UNAUTHENTICATED` "Unauthorized" (`f8a63a7e-e033-40bb-a30f-7638f89bd596`), so the person sees a successful sign-in and a broken app. With two-factor, `signIn` hands out an `mfaChallenge` (confirming the password is right) and `completeMfaSignIn` then says "Invalid or expired challenge" (`1ba018de-4c6f-4ed7-a054-43f50d66d27b`). `AuthenticationService.signIn` checks lockout and password but not `isActive` (refresh and MFA completion do). Existing access tokens of the archived account are refused, as they should be.

### UAT-065 Maintenance jobs are lost on a database pool timeout
- **Journey:** O-12 · **Persona:** Owner · **Type:** Performance · **Severity:** S3 · **Status:** Fixed in ea3958b (repro e2e; round 2: confirmed in code and the scheduler setup; a pool timeout could not be forced)
- **Steps:** `failedJobs(queue: MAINTENANCE)` on 2026-12-15 (`84909f99-5969-4016-a834-3f7aba98bcad`).
- **Expected:** a scheduled job that cannot get a database connection tries again before it counts as failed; the payment sweep in particular should not silently skip a run.
- **Actual:** `analytics.rollup` (08:15 UTC), `payments.sweep` and `payments.diff-previous-day` failed with "Transaction API error: Unable to start a transaction in the given time" after 1 of 1 attempts (repeatable jobs get a single attempt). `retryFailedJob` re-ran the rollup fine (`e418a156-1c9f-404a-bc24-a42fba568a12`), so the work was possible; only the pool was busy. No alert fires on a failed maintenance job, so nobody learns of it without looking.

### UAT-066 The store has no business address
- **Journeys:** O-01, O-02 · **Persona:** Owner · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 8ac2c24 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Expected:** the store's postal address (and GhanaPost GPS) alongside its legal name and TIN, for invoices, receipts, emails and the contact page; a logo for emails.
- **Actual:** `StoreSettings` has legal and trading name, TIN, VAT flag, support email and phone, return window, reminder delay; no address or logo, and `currency` is fixed (GHS). A Ghana VAT invoice needs the supplier's address (see UAT-038).

### UAT-067 A VAT-registered store can clear its TIN
- **Journey:** O-02 · **Persona:** Owner · **Type:** Bug · **Severity:** S4 · **Status:** Fixed in 8ac2c24 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** `updateStoreSettings({ vatRegistered: true, tin: null })`.
- **Expected:** `BAD_REQUEST`: a VAT-registered business has a TIN.
- **Actual:** accepted (`c7070fbf-f685-4e5f-80d6-6857fc662f88`); the setting was put back at once.

### UAT-068 A one-day export is refused
- **Journey:** O-10 · **Persona:** Owner, Manager · **Type:** API · **Severity:** S4 · **Status:** Fixed in 66cb14d (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** `GET /exports/orders/with-customers?from=2026-12-15&to=2026-12-15`.
- **Expected:** today's orders (an inclusive day range, as the reports take with `firstDay`/`lastDay`), or a message that says `to` is exclusive.
- **Actual:** `400` "from must be before to"; it works with `to=2026-12-16`. Without dates the message is "from must be a valid ISO 8601 date string" (`003b47b4-d62f-4e54-b429-64a5d2079e91`). Reports and exports use different range conventions.

### UAT-069 A new store cannot get its Owner without 500 sample products
- **Journey:** O-01 · **Persona:** Owner · **Type:** Gap · **Severity:** S2 · **Status:** Fixed in 8ac2c24 (repro e2e; round 2: confirmed in code and the backend e2e; a fresh store was not set up live)
- **Steps:** on an empty database (`emma_uat_fresh`, 2026-12-15) run the migrations and the documented seed (`npx prisma db seed` with `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD`), then set the store up as its Owner and sell.
- **Expected:** a way to create the first Owner of a real store on its own (a bootstrap command or a first-run sign-up), leaving the catalogue empty; sample data only on request.
- **Actual:** `prisma/seeders/main.ts` is the only path to the first Owner and always also creates 10 brands, 11 categories with subcategories and 500 **PUBLISHED** faker products, each with stock up to 1,000 units at the default location and placeholder images, so a store launched this way sells invented goods until someone removes them. The Owner is named "Super Admin" with the email not verified. The rest of O-01 works from an empty database: store details, VAT 15% + NHIL 2.5%, a Greater Accra zone with a rate, a pickup point with hours, a category, a product, a Manager account, then a customer signs up, places order #10001 (GHS 377.50) and pays on Paystack's test checkout; `verifyPayment` makes it CAPTURED and the order CONFIRMED (`09c50e45-0391-4716-9cba-38da566c3334`).

### UAT-070 Two-factor codes can be guessed without a per-account limit
- **Journey:** X-03 · **Persona:** Owner, Manager · **Type:** Security · **Severity:** S2 · **Status:** Fixed in 41c6d17 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** `signIn` the Owner with the right password, then `completeMfaSignIn` six times with wrong codes on the same challenge (`7fb10a39-4c8d-4e76-b641-7d2ff74c292f` … `aa24d6ef-c434-4c87-9e13-584ddfa0eab9`).
- **Expected:** failed second-factor attempts are counted per account (and per challenge): after a few the challenge is void and the account cools down, as `signIn` does for passwords (UAT-026).
- **Actual:** every attempt answers "Invalid two-factor code" and the challenge stays usable for its 5 minutes. `AuthenticationService.completeMfaSignIn` verifies the stateless challenge and the code and counts nothing; new challenges come from `signIn` with the known password at will. The only brake is the per-IP auth limit (5/min), which a client can sidestep (UAT-071). Someone who has a staff password can therefore keep guessing the 6-digit code (3 valid codes per 30 s with the ±1 step window) from many addresses. `stepUp` was not tried but takes a code the same way.

### UAT-071 Rate limits trust a client-sent X-Forwarded-For
- **Journey:** X-03 · **Persona:** All · **Type:** Security · **Severity:** S3 · **Status:** Fixed in fca1e58 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** 8 failed `signIn` calls in a row, each with a different `X-Forwarded-For` header (`a9a59458-f0b3-41c1-8f7d-b546c419e8ad` … `565efab9-90a4-4f4f-88e9-5ce99f8657df`); without the header the 6th is refused as too many requests.
- **Expected:** the throttle keys on an address the client cannot choose: `trust proxy` set to the deployment's real proxy hops (or the proxy's own client-IP header), checked when hosting is chosen.
- **Actual:** all 8 answered "Invalid email or password". `main.ts` sets `app.set('trust proxy', 1)` with the comment "Trust requests from the loopback address", but `1` trusts one hop from any address, so whatever the client puts last in `X-Forwarded-For` becomes `req.ip` when nothing in front rewrites the header. Behind exactly one proxy that appends the address it is safe; served directly, or behind a CDN plus a load balancer (P9-C plans a CDN), every per-IP limit (auth 5/min, global 120/min, velocity per IP) can be sidestepped. The load test relies on this on purpose.

### UAT-072 A reused refresh token does not end the session
- **Journey:** X-03 · **Persona:** Customer, staff · **Type:** Security · **Severity:** S3 · **Status:** Fixed in fca1e58 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** sign up, refresh with R1 (gets R2), refresh with R1 again, then refresh with R2 (`4c07cc14-a226-47c0-bdbd-7ff0d7e674bf`, `d7050d41-a56c-4300-b404-4686c972b6f0`, `889ff7d9-606f-4b94-843e-a9cc52100f73`).
- **Expected:** presenting an already-rotated refresh token is treated as theft: it is refused and the whole session (R2 and its successors) is revoked, so whoever holds the stolen token and the real user are both signed out.
- **Actual:** R1 is refused (correct) but R2 keeps working, so if an attacker refreshed first they keep the session and only the real user is logged out.

### UAT-073 Customers read the reasons staff write on status changes
- **Journey:** X-01 · **Persona:** Customer · **Type:** Security · **Severity:** S3 · **Status:** Fixed in b81b73d (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** as the customer, `order(orderId){ timeline{ reason } shipments{ events{ reason } } }` on their own order #10174.
- **Expected:** reasons typed by staff (failed delivery, cancellation, override notes) stay staff-only like `actorId`, which is refused; customers get the curated `trackingTimeline`, which leaves actor and reason out by design.
- **Actual:** `actorId` is FORBIDDEN but `reason` is returned on both, e.g. "UAT e2e: customer not reachable", "Cash collected on delivery" (`4374983a-0baf-4210-8410-d83057e00cb5`). Anything a rider or manager writes about a customer is shown to that customer.

### UAT-074 A NUL character in text input is a 500
- **Journey:** X-04 · **Persona:** All · **Type:** Bug · **Severity:** S3 · **Status:** Fixed in e13e66e (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** send `\u0000` inside a coupon code (`checkoutQuote`, `validateCouponCode`), a profile name, an address street, a product question or a public `productBySlug` slug.
- **Expected:** `BAD_USER_INPUT` (text may not contain control characters), as the email field already answers.
- **Actual:** `INTERNAL_SERVER_ERROR` every time (`071c4093-2ac2-47e5-b662-e04fbe0aa7af`, `ce966ec3-aa7f-4b28-af5b-e5ee19466df5`, `1d5c3d7f-5886-4539-81eb-150e61a73684`, `26aaca55-73c0-4d61-b14d-cfea2f13914f`, `eeb14f16-3f44-4d53-9be7-1d4bc945453a`, `cf918d9a-c4b7-472b-8420-3a95947a7eac`): PostgreSQL refuses NUL in text. Each one is reported to Sentry as a server error, so anonymous visitors can fill the error tracker (and trip error-rate alerts) with one-line requests. Product search with a NUL answers normally.

### UAT-075 Another customer’s payment id answers UNAUTHENTICATED
- **Journey:** X-02 · **Persona:** Customer · **Type:** API · **Severity:** S4 · **Status:** Fixed in f43d158 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** customer A calls `payment(id)` with customer B's payment id; `verifyPayment` with B's reference.
- **Expected:** `NOT_FOUND` (as orders, returns, addresses and cart lines answer) or `FORBIDDEN`.
- **Actual:** `payment(id)` answers `UNAUTHENTICATED` "You do not have access to this payment" (`42ed1f7b-9923-49ee-90b7-b6ef73360234`), which a client treats as "signed out" and may drop the session; `verifyPayment` answers `FORBIDDEN` with the same message (`6dae5132-578e-4609-917b-5610dee82653`). No data leaks; the other cross-account reads all answer `NOT_FOUND`.

### UAT-076 A double-submitted order answers "Cart is empty"
- **Journey:** X-06 · **Persona:** Customer · **Type:** API · **Severity:** S4 · **Status:** Fixed in 7a8b45b (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** send the same `createOrder` (same cart, same quote hash) twice at once, as a double click would (`182fd1d6-3b43-4a16-a625-3e4f8e7b532d`, `f74049ad-5712-44ef-8d80-f9c783b0eeb6`).
- **Expected:** one order; the repeat returns that order (an idempotency key, as `refundOrder` and `/payment/initialize` take) or a reason the client can recognise.
- **Actual:** the first places order #10184, the second answers `NOT_FOUND` "Cart for user … is empty", so the shopper sees an error although the order went through. Related: the buyer who loses the race for the last unit gets `BAD_REQUEST` "… out of stock or no longer on sale" with no `reason` (`5b824133-a35d-42aa-8016-8227354af0cb`). Races themselves hold: last unit, flash-sale cap and full slot each give exactly one order.

### UAT-077 A refund with an unknown outcome stays SENDING forever
- **Journey:** X-07 · **Persona:** Manager, Owner, Customer · **Type:** Dead end · **Severity:** S2 · **Status:** Fixed in a2e9ad2 (repro e2e; round 2: the refund queue and settleRefund work; a lost provider answer could not be forced)
- **Steps:** send a refund (`refundOrder`, `refundReturn` or `processPendingRefund`) while Paystack times out, answers 5xx or answers something unreadable.
- **Expected:** a way to settle the refund: a refund webhook, a sweep that asks Paystack (`listTransactions` exists on the port) or a staff action to mark it processed or failed after checking the dashboard.
- **Actual:** `RefundsService.send` leaves it SENDING on purpose, so it is never sent twice (`refunds.service.ts` around line 238 and 298). Nothing moves it afterwards. It cannot be resent (`SENDABLE_REFUND_STATUSES` is PENDING and FAILED only, `refund.repository.ts:30`). No refund event is mapped from the webhooks, no job looks at SENDING refunds and no mutation settles one. As a result:
  - a return in REFUND_PENDING never reaches REFUNDED;
  - an order in PAYMENT_REVIEW never reaches CANCELLED;
  - the amount keeps counting against the refund caps (`refund-cap.ts:19`), so the order cannot be refunded again.
- **Same family:** a PENDING refund cannot be voided (no operation in `schema.gql`). After a LOST or ACCEPTED dispute, `assertRefundAllowed` refuses to send it, so it stays PENDING forever with the same knock-on effects.
- **Evidence:** read in code (subagent sweep, checked by hand); not reproduced live (it needs a provider failure).

### UAT-078 A returned shipment, or a refund of undelivered units, leaves the order in fulfilment forever
- **Journey:** X-07 · **Persona:** Manager, Customer · **Type:** Dead end · **Severity:** S2 · **Status:** Fixed in 6e82134 (repro e2e; round 2: partly, units freed and order cancel restocks; the order then waits IN_FULFILMENT without guidance (UAT-106))
- **Steps:** on an online order with two shipments, deliver one and move the other FAILED_DELIVERY → RETURNED. Or deliver part of an order and refund (`refundOrder`) the units that were never shipped.
- **Expected:** returned goods come back into stock (or staff are asked to inspect them); the units can be shipped again or refunded; the order completes once every unit is delivered or refunded.
- **Actual:** nothing reacts to RETURNED.
  - There is no restock, and serial units stay SOLD.
  - The units stay allocated: `unshippedQuantities` frees only CANCELLED shipments (`shipment-allocation.ts:34`), so they cannot be shipped again.
  - They cannot be returned, because returns need a DELIVERED shipment.
  - `adminCancelOrder` refuses because a shipment was delivered.
  - Completion is checked only on shipment steps (`completeIfDelivered`, `shipments.service.ts:106/214`); a processed refund never calls it. A refund made after the last shipment step therefore leaves the order IN_FULFILMENT.
- **Knock-on:** no loyalty points are earned, the referral stays PENDING and the goods are off the books until someone records a FOUND adjustment. The only way out today is a hack: create a shipment of leftover units, then cancel it.

### UAT-079 Nobody is told to send the refund of a late payment
- **Journey:** X-07 · **Persona:** Manager, Customer · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 5efe5a0 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** a payment is captured after its order was cancelled or expired (or is otherwise not accepted).
- **Expected:** the refund is sent automatically, or staff get an alert and a work queue.
- **Actual:** the order moves to PAYMENT_REVIEW and a PENDING auto-refund is created (`payment.repository.ts:495-515`). The only trace is a warning in the log (`payment.service.ts:358`): no outbox event, no email, no staff list beyond filtering `refunds(status: PENDING)`. Until someone runs `processPendingRefund`, the customer's money stays held and the order stays in review. The same applies to the PENDING refund a paid order's cancellation records.

### UAT-080 An import can stay APPLYING with no way out
- **Journey:** X-07 · **Persona:** Owner, Manager, Inventory clerk · **Type:** Dead end · **Severity:** S3 · **Status:** Fixed in ea3958b (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** upload an import without a dry run. Then make queueing the apply job fail after the job row is set to APPLYING (`import-validator.ts:124-142`), for example with a Redis blip, or lose the BullMQ job while it is QUEUED, VALIDATING or APPLYING.
- **Expected:** a retry picks it up, a sweep fails it, or staff can cancel or re-apply it.
- **Actual:**
  - The validate job is retried, but its claim accepts only statuses before VALIDATING (`import-validator.ts:38-45`), so the retry skips and succeeds. The import sits in APPLYING with no apply job.
  - Staff can cancel only QUEUED or VALIDATED jobs, and re-apply only VALIDATED or FAILED ones.
  - The 30-day purge skips APPLYING jobs.
  - Only `onFailed` moves a job to FAILED, and that needs the BullMQ job to exist.
- **Evidence:** read in code; not reproduced live.

### UAT-081 Customers and staff are not told about several events
- **Journey:** X-10 · **Persona:** Customer, Manager, Owner · **Type:** Gap · **Severity:** S2 · **Status:** Fixed in 35c6bf7 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** cancel an order (customer or staff), let an online order expire, approve or reject a return, answer a question, reply to a review, change a password or MFA, let points near expiry, open a dispute, record a short remittance.
- **Expected:** what a shop sends: a cancellation or expiry email/SMS (with the refund, if any), the return decision, a notice when a question is answered, a security notice to the account, a points-expiry reminder, and an alert to staff for disputes and cash shortfalls.
- **Actual:** the sender (`notification-sender.ts`) emails order status only for COMPLETED (`EMAILED_ORDER_STATUSES`).
  - Cancelled and expired orders get nothing. In the data, orders #10176, #10177 and #10181 to #10188 have only `order.placed:IN_APP` rows.
  - `return.status_changed.v1`, `payment.dispute_opened.v1` and `cod.remittance_discrepancy.v1` are only logged.
  - No template exists for answered questions, review replies, security changes or points expiry.
- **Related:** failed delivery is UAT-047. Locally, email and SMS rows are SKIPPED because no provider is configured, which is expected.

### UAT-082 Ninety kinds of refusal have no reason code
- **Journey:** X-09 · **Persona:** All · **Type:** API · **Severity:** S3 · **Status:** Fixed in 21dc78e (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** classify every refusal from the C11 runs (227 distinct code/message pairs from 38 logs).
- **Expected:** every refusal a client must react to carries `extensions.reason`, and the same failure has the same code everywhere.
- **Actual:**
  - **Missing reasons.** 60 BAD_REQUEST kinds and 30 CONFLICT kinds have no `reason`. Some are already logged one by one (UAT-005, 007, 015, 027, 030, 042, 056, 063). Not yet covered:
    - cancelling an order in the wrong status;
    - the state-machine CONFLICTs of transfers, purchase orders, returns, disputes and shipments ("… is no longer …");
    - duplicates (names, SKU, coupon code, tax, supplier, role, email);
    - the stock-adjustment rules;
    - a product already in the wishlist;
    - an expired guest cart;
    - a delivery quote without `shippingAddressId`.
  - **Inconsistent codes.**
    - A wrong two-factor code is BAD_REQUEST in `stepUp` but UNAUTHENTICATED in `completeMfaSignIn`.
    - A wrong old password is FORBIDDEN.
    - "Forbidden resource" never names the missing permission (1,188 such refusals in the X-01 sweep), so a client cannot say what the user lacks.
    - Prisma's unique-key fallback reads "A record with this kind, value already exists".
  - Messages themselves are specific and safe.

### UAT-083 The margin report is over the cost limit above 13 rows
- **Journey:** X-08 · **Persona:** Owner, Manager · **Type:** API · **Severity:** S3 · **Status:** Fixed in 66cb14d (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** `marginReport` with the console's document (per-product rows with their money fields) and `first` 13, 14, 15, 100.
- **Expected:** the documented range 1-100 works.
- **Actual:** 13 rows answer in 47 ms (`97327054-7422-477d-8bd5-edcecd1fab58`). From 14 rows the request is refused before it runs: `GRAPHQL_VALIDATION_FAILED` "Query cost 3053 exceeds the maximum of 3000" (`7fb2d11b-b541-47d9-9a1d-885da5eeadb6`); 15 rows cost 3271 and 100 rows cost 21801 (`2e8bd9c1-ece8-4df5-8abf-906d5e9e464e`). Each money object is costed as a field per row. `topProducts` with `first: 100` passes (35 ms). Every other screen is fast: storefront p90 ≤ 171 ms, customer ≤ 133 ms, staff ≤ 355 ms (365-day sales by day).

### UAT-084 Low-stock alerts are used up when nobody can receive them
- **Journey:** X-07 · **Persona:** Owner, Inventory clerk · **Type:** Bug · **Severity:** S4 · **Status:** Fixed in 9fa68c7 (repro e2e; round 2: confirmed in code; the digest runs 06-21 UTC)
- **Steps:** have no active staff member holding `inventory.alerts`, or have none with a reachable email; let a variant go low.
- **Expected:** the alerts stay PENDING (or are flagged) until someone can receive them.
- **Actual:** the digest marks them SENT with a digest id and records no event (`low-stock-alerts.service.ts:52-62`), so the alerts are used up silently.

### UAT-085 A transfer can dispatch to or from a deactivated location
- **Journey:** X-07 · **Persona:** Inventory clerk · **Type:** Bug · **Severity:** S4 · **Status:** Fixed in 9fa68c7 (repro e2e; round 2: journey re-run ✅ 2026-12-19)
- **Steps:** create a stock transfer, deactivate its source or destination, then dispatch and receive it.
- **Expected:** dispatch is refused, or the clerk is warned.
- **Actual:** only `createStockTransfer` checks `isActive` (`stock-transfers.service.ts:83-85`). Stock can land at a location customers never see. A DISPATCHED transfer also has no cancel; a short receipt is the only way out.

### UAT-086 Demo customers have addresses but no default address
- **Journey:** C12-A · **Persona:** Customer · **Type:** Bug · **Severity:** S4 · **Status:** Fixed in 5d1e151 (repro tests; merged-tree full e2e 1325/1325, 2026-12-21)
- **Steps:** after `npx prisma migrate reset --force && npm run seed:demo`, read `addresses` of the demo customers.
- **Expected:** one default per customer with addresses (P10-K.1: the first address saved is the default; migration `20261225300000_default_address` backfills that way).
- **Actual:** 11 of 13 demo customers have addresses and none marked default: the demo seeder creates them directly with `prisma.address.create` (`prisma/seeders/demo-electronics.ts:330`) without `isDefault`, after the migration has run.
- **Evidence:** database read after the 2026-12-18 re-seed; the migration itself backfills correctly.

### UAT-087 `Payment.paymentMethod` is a free string with mixed values
- **Journey:** M-21, CA-03 · **Persona:** Manager, Cashier · **Type:** API · **Severity:** S4 · **Status:** Fixed in 9ac3a45 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23)
- **Steps:** `orderPayments` / `payments` over demo and new orders.
- **Expected:** an enum a client can branch on.
- **Actual:** `String!` holding `CASH_ON_DELIVERY`, `CASH`, the online channel (`CARD`, `MOBILE_MONEY`) from the app, and `card` / `mobile_money` / `cash` from the demo seeder (`prisma/seeders/demo-electronics.ts:1458`).
- **Suggested direction:** expose an enum (provider + channel) and fix the seeder's lower-case values.

### UAT-088 `orderPayments` answers an empty list for an unknown order
- **Journey:** M-21 · **Persona:** Cashier, Support, Manager · **Type:** API · **Severity:** S4 · **Status:** Fixed in 9ac3a45 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23)
- **Steps:** `orderPayments(orderId: "<id that does not exist>")`.
- **Expected:** `NOT_FOUND`, as the other order reads do.
- **Actual:** `[]`, the same answer as an unpaid order (`PaymentService.getOrderPayments` reads attempts without checking the order, `src/payment/payment.service.ts:174`).

### UAT-089 `closeMyAccount` declares its required password optional
- **Journey:** C-35 · **Persona:** Customer · **Type:** API · **Severity:** S4 · **Status:** Fixed in f0a4cc6 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23)
- **Steps:** read the schema for `closeMyAccount`.
- **Expected:** `closeMyAccount(input: CloseMyAccountInput!)` with `password: String!`, since the password is always required.
- **Actual:** `closeMyAccount(input: CloseMyAccountInput): Boolean!` and `password: String` (`schema.gql:866`, `data-protection.resolver.ts:49`); a client learns it is required only from the refusal.

### UAT-090 A double-submitted walk-in sale is recorded twice
- **Journey:** CA-10 · **Persona:** Cashier · **Type:** Bug · **Severity:** S2 · **Status:** Fixed in 4c95bce (repro tests; merged-tree full e2e 1325/1325, 2026-12-21)
- **Steps:** `counterSaleQuote` for 2 cables, then `recordCounterSale` twice with the same `quoteHash` (a double click, or a retry after a timeout).
- **Expected:** one sale; the second call returns the first (as `createOrder` does with `idempotencyKey`, P10-O.3) or is refused.
- **Actual:** two COMPLETED sales #10119 and #10120, two invoice numbers, two cash collections on the Cashier's till, 4 units off the shelf. `RecordCounterSaleInput` has no idempotency key.
- **Evidence:** `4659ec34-…`, `c5735c1f-…` (C12-U.3). #10120 was refunded and its units put back with a CORRECTION afterwards.

### UAT-091 A MoMo reference is accepted again in another case or with spaces
- **Journey:** CA-10 · **Persona:** Cashier · **Type:** Security · **Severity:** S2 · **Status:** Fixed in 4c95bce (repro tests; merged-tree full e2e 1325/1325, 2026-12-21)
- **Steps:** a MoMo counter sale with reference `UAT3MOMOMXTPAF99` (#10121), then another sale with ` uat3momomxtpaf99 `.
- **Expected:** `MOBILE_MONEY_REFERENCE_USED`: one MoMo payment cannot pay for two sales, whatever the case or spacing typed.
- **Actual:** the exact repeat is refused, but the lower-case one is a new sale #10123, stored as `momo:uat3momomxtpaf99` (trimmed, case kept). The reference is not normalised before the uniqueness check.
- **Evidence:** `d08e36e0-…` (C12-U.3).

### UAT-092 A walk-in sale cannot be returned or voided
- **Journey:** CA-10 · **Persona:** Manager, Cashier · **Type:** Dead end · **Severity:** S3 · **Status:** Fixed in 95b177a (repro tests; merged-tree full e2e 2026-12-22)
- **Steps:** Manager `acceptReturnOutsidePolicy` on walk-in sale #10120, to take back goods of a mistaken or returned sale.
- **Expected:** a walk-in customer can bring a faulty item back with the receipt; a wrong sale can be voided with the goods back on the shelf.
- **Actual:** `BAD_REQUEST` `GUEST_ORDER_NOT_ATTACHED` (`0adb0177-…`): the guest-order rule catches walk-in sales, which can never get an account. Only `refundOrder` works, and it never restocks, so a void is a refund plus a manual stock correction. The Cashier can do neither.

### UAT-093 Cash handed back at the counter never leaves the till
- **Journey:** CA-06, CA-07 · **Persona:** Cashier, Manager · **Type:** Bug · **Severity:** S2 · **Status:** Fixed in 9fd54d8 (repro tests; merged-tree full e2e 1325/1325, 2026-12-21)
- **Steps:** Manager refunds cash sale #10120 (118.00, CASH, PROCESSED at once) and MoMo sale #10123 (59.00, CASH); read the Cashier's `unremittedCashCollections` and `codCashReport`.
- **Expected:** a cash refund paid out of a till lowers what that till must hand in, or is listed against it, so the end-of-day count matches.
- **Actual:** the collection for #10120 stays unremitted at 118.00 and the Cashier's outstanding stays 1806.00 (`a5415a15-…`, `6d7a42fa-…`); nothing records who paid the cash out or from which till. The Cashier will be 177.00 "short" when handing in. COD refunds handed back by staff have the same gap.

### UAT-094 The receipt of a phone sale has no IMEI or warranty
- **Journey:** CA-10 · **Persona:** Cashier, Customer · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 95b177a (repro tests; merged-tree full e2e 2026-12-22)
- **Steps:** serial sale #10125 (itel A70, 12-month warranty); read `Order.receipt` and its `html`.
- **Expected:** the IMEI/serial and the warranty end on the receipt, as customers need it for warranty claims.
- **Actual:** `OrderReceiptLine` has no serials; the html shows neither the IMEI nor the warranty.

### UAT-095 Staff cannot find a product by SKU or barcode, or a customer by a local phone or full name
- **Journey:** CA-10, S-03, M-32 · **Persona:** Cashier, Support, Manager · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 0f3b6df (repro tests; merged-tree full e2e 2026-12-22)
- **Steps:** as Cashier `adminProducts(filterArgs: { search: "EE-ORAIMO-USBC-CABLE-1" })`; as Support or Manager `users(filter: { phoneNumber: "0240001004" })`, `"024 000 1004"`, and `users(filter: { name: "Nana Appiah" })`.
- **Expected:** a scanned barcode or typed SKU finds the variant to sell (counter sales take variant ids); a phone typed as the caller says it finds them, as `orders(phone)` does; a first and last name finds the customer.
- **Actual:** the SKU search returns nothing (search covers names and descriptions; no lookup by SKU or barcode, and demo variants have no barcode). `users(phoneNumber)` matches only `+233240001004`; the local forms return an empty list. A full name returns nothing; only a contiguous part of one name matches.
- **Evidence:** `620f7263` (C12-U.4); C12-U.3 walk. The console's M-32 local-phone test is marked `test.fail()` until this is fixed.

### UAT-096 Counter-sale refusals speak in shipment terms, and the VAT split is one pesewa off
- **Journey:** CA-10 · **Persona:** Cashier · **Type:** API · **Severity:** S4 · **Status:** Fixed in 526f91f (repro tests; merged-tree full e2e 1370/1370, 2026-12-23)
- **Steps:** `recordCounterSale` of a serial-tracked phone without `serials`; a cash sale of 2 cables at 59.00.
- **Expected:** "Line 1 (itel A70) needs 1 serial", refused before anything is written; tax lines that add up per line.
- **Actual:** `SERIALS_NOT_ASSIGNED` "Assign a serial to every unit before dispatch: shipment line "cmxtpee5n…" has 0 of 1" (`d5801cfb-…`, 473 ms: the sale is built and rolled back). The cashier never saw a shipment. The tax split is computed per unit and multiplied (9.83 × 2 = 19.66) where the line's own share is 19.67: VAT 14.74 instead of 14.75 on the tax invoice.

### UAT-097 Nobody on the staff side is told about a failed delivery
- **Journey:** R-03 · **Persona:** Manager, Support · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 70cfd47 (repro tests; merged-tree full e2e 2026-12-22)
- **Steps:** rider1 `failMyDelivery` on #10117.
- **Expected:** the customer's SMS says the shop will contact them to arrange another delivery, so the shop needs an alert or list of failed deliveries to call back.
- **Actual:** no staff feed entry or email; `orders` cannot filter by shipment status, so staff find FAILED_DELIVERY shipments only by opening each IN_FULFILMENT order. The rider can also start again at once without anyone arranging it.

### UAT-098 Riders keep every past customer's address and phone, and cannot see the cash they hold
- **Journey:** R-01 · **Persona:** Rider · **Type:** Security · **Severity:** S3 · **Status:** Fixed in a37d9f6 (repro tests; merged-tree full e2e 2026-12-22)
- **Steps:** rider1 `myDeliveries(status: [DELIVERED], first: 100)`; then look for the cash they collected and not handed in.
- **Expected:** recipients of open and today's deliveries only; past ones without phone and address (data minimisation, Data Protection Act 2012). A rider can see their own unremitted cash to check it against the cashier.
- **Actual:** 28 delivered shipments back to 2026-09-18 with recipient phone and street (`90044da1-…`). After delivery `amountToCollect` is null and riders have no read of their collections (`unremittedCashCollections` needs `cod.cash.manage`, `3346cb10-…`).

### UAT-099 Field-level refusals carry the reason only inside `originalError`
- **Journey:** CA-09, C-21, X-09 · **Persona:** All · **Type:** API · **Severity:** S3 · **Status:** Fixed in 4a87612 (field refusal extensions restored in `formatError`, P11-C.2); production-mode tests 85fff28 (repro tests; e2e partial-refunds + stock-ledger 40/40, 2026-12-23)
- **Steps:** anonymous `productBySlug { trackSerials }`; customer `order { timeline { reason } }` or `receipt { cashierName }`.
- **Expected:** like every other refusal since P10-E.2: `extensions.reason: MISSING_PERMISSION` and `permissions`.
- **Actual:** `extensions: { code: FORBIDDEN, originalError: { message, extensions: { permissions, reason } } }` (`dd6e626a-…`, `4ea2e4e7-…`; also `eacf8b00-1052-426e-91b4-7cd0d41be539`, `0e1f6f40-74ec-4118-ab66-76ac11b28781` for `Product.totalStock`). `originalError` is only there because development includes it, so in production the reason and permissions are gone. `refusal-contract.spec.ts` does not cover field middleware.

### UAT-100 Receipts show no store address and no credit note after a refund
- **Journey:** CA-10 · **Persona:** Cashier, Customer · **Type:** Gap · **Severity:** S4 · **Status:** Fixed in 95b177a (repro tests; merged-tree full e2e 2026-12-22)
- **Steps:** read the receipt of #10118 and #10119; refund #10120 and read its receipt.
- **Expected:** a tax invoice names the seller's address (the selling shop's is known on the pickup point); a refunded sale gets a credit note.
- **Actual:** `storeAddress: null` on a "Tax invoice" with TIN (the demo store has none set) and no fallback to the shop; #10120 (`paymentStatus: REFUNDED`) still has the plain sale receipt.

### UAT-101 A counter pickup is announced as "delivered"
- **Journey:** CA-03 · **Persona:** Customer, Cashier · **Type:** Gap · **Severity:** S4 · **Status:** Fixed in bccb2ed (repro tests; merged-tree full e2e 2026-12-22)
- **Steps:** collect cash for pickup order #10118 at the counter; also `recordCodPayment` before the order is in fulfilment.
- **Actual:** the customer's feed says "Your order #10118 has been delivered" for goods they collected. The early cash refusal reads "cash can only be recorded for a IN_FULFILMENT order" (grammar) and does not say a shipment must be created first.

### UAT-102 Customer emails are signed "Emma Commerce", not the store
- **Journey:** S-04, CA-10 · **Persona:** Customer · **Type:** Gap · **Severity:** S4 · **Status:** Fixed in bccb2ed (repro tests; merged-tree full e2e 2026-12-22)
- **Actual:** `support.replied` and `order.completed` emails end with "Emma Commerce" while the store trades as "Emma Electronics" (receipt `storeTradingName`).

### UAT-103 Image upload fails locally with 503 instead of using the dev stub
- **Journey:** M-03, C-25, C-26 · **Persona:** Manager, Customer · **Type:** Testability · **Severity:** S4 · **Status:** Fixed in 5d1e151 (repro tests; merged-tree full e2e 1325/1325, 2026-12-21)
- **Steps:** as Manager `POST /upload/single-image` with a small PNG on the local stack.
- **Expected:** outside production without working Cloudinary, the placeholder `https://dev-image-stub.invalid/...` (P10-T.1).
- **Actual:** 503 `IMAGE_STORAGE_UNAVAILABLE` after 823 ms (`49ea934b`); return and review photos the same (`7ee011a1-8af7-4103-a9b8-f7ebf55af3a6`, `6886ea0b-f3a3-420f-b971-651375c4695c`). The stub applies only when all three `CLOUDINARY_*` are unset; the local environment appears to have values Cloudinary rejects, so uploads cannot be tested.
- **Suggested direction:** fix the local env, or document that placeholder values break uploads (or treat placeholder values as unset outside production).

### UAT-104 The Inventory clerk cannot create any product
- **Journey:** M-03 · **Persona:** Inventory clerk · **Type:** Gap · **Severity:** S4 · **Status:** Fixed in 3783fdb (D3: stays with Owner and Manager, documented in the roles table and permission catalogue; 2026-12-22)
- **Steps:** as clerk `createProduct`, with or without a price (even `basePrice` 0).
- **Expected:** a decision: either the clerk can create a draft without a price, or catalogue entry is Manager only and documented so.
- **Actual:** `MISSING_PERMISSION` `catalog.price.write` (`557f6246`), because every product needs a priced default variant (a side effect of the UAT-052 fix).

### UAT-105 The Inventory clerk cannot receive or inspect returns
- **Journey:** M-24 · **Persona:** Inventory clerk · **Type:** Gap · **Severity:** S4 · **Status:** Fixed in 3783fdb (repro tests; merged-tree full e2e 2026-12-22)
- **Steps:** as clerk `receiveReturn` on an APPROVED return.
- **Expected:** the person booking goods into the stockroom can book returned units in.
- **Actual:** `MISSING_PERMISSION` `return.manage`; only Owner, Manager and Support can.

### UAT-106 Staff mark a delivery failed without a reason; a returned shipment leaves the order waiting
- **Journey:** M-20 · **Persona:** Manager · **Type:** Bug · **Severity:** S4 · **Status:** Fixed in 70cfd47 (repro tests; merged-tree full e2e 2026-12-22)
- **Steps:** COD order #10140, `updateShipmentStatus(FAILED_DELIVERY)` as Manager without a reason, then RETURNED.
- **Expected:** a reason required, as on the rider path; after RETURNED, a clear next step for staff.
- **Actual:** accepted without a reason (`a65edb17`); after RETURNED (`08338809`) the order stays IN_FULFILMENT, and stock comes back only if staff think to cancel the order. Related: UAT-078 (now partly fixed: the units are freed).

### UAT-107 `relatedProducts(first: 100)` is refused without a reason
- **Journey:** M-35 · **Persona:** Guest, Manager · **Type:** API · **Severity:** S4 · **Status:** Fixed in 4a87612 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23)
- **Actual:** `BAD_REQUEST` without `extensions.reason` (`92266ead`); the refusal contract asks for one.

### UAT-108 Zone towns are shown to staff lower-cased
- **Journey:** M-29 · **Persona:** Manager · **Type:** Gap · **Severity:** S4 · **Status:** Fixed in 4a87612 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23)
- **Steps:** add town "Tema" to a zone; read the zone back.
- **Actual:** staff see the stored match form "tema"; the name as typed is lost.

### UAT-109 The staff order view shows refunds without method or note
- **Journey:** M-24 · **Persona:** Manager, Support · **Type:** Gap · **Severity:** S4 · **Status:** Fixed in 526f91f (repro tests; merged-tree full e2e 1370/1370, 2026-12-23)
- **Actual:** `Order.refunds` is the customer `OrderRefund` (status REFUNDED rather than PROCESSED, no method, no internal note); staff must use `refundQueue` or the payment to see how money went back.

### UAT-110 A product created below its low-stock threshold never raises an alert
- **Journey:** M-15 · **Persona:** Inventory clerk, Manager · **Type:** Bug · **Severity:** S4 · **Status:** Fixed in 4a87612 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23)
- **Steps:** create a product with opening stock at or below `lowStockThreshold`.
- **Actual:** it is in `lowStock` with `alertPending: false`, and no digest entry is ever made (only a crossing records `inventory.low_stock.v1`).

### UAT-111 The Inventory clerk cannot read the stock-take variance report
- **Journey:** M-15 · **Persona:** Inventory clerk · **Type:** Gap · **Severity:** S4 · **Status:** Fixed in 3783fdb (D3: stays with Owner and Manager, documented in the roles table and permission catalogue; 2026-12-22)
- **Actual:** `stockTakeVarianceReport` needs `inventory.stocktake.approve`; the clerk who counted cannot see what they submit. Expected quantities are hidden from counters on purpose (P4-B.1), so this may be intended: confirm and document.

### UAT-112 An empty-cart checkout quote shows the user's internal id
- **Journey:** M-35 · **Persona:** Customer · **Type:** Security · **Severity:** S4 · **Status:** Fixed in 526f91f (repro tests; merged-tree full e2e 1370/1370, 2026-12-23)
- **Steps:** `checkoutQuote` for a customer with no cart.
- **Actual:** `NOT_FOUND` whose message contains the user's internal id, with no `extensions.reason`.

### UAT-113 Cart and checkout take about 1 s under concurrent load
- **Journey:** M-33 · **Persona:** Customer · **Type:** Performance · **Severity:** S4 · **Status:** Open: watch item (P11-A.3 recheck: peak3x thresholds failed on the shared dev host and the old baseline was equally slow there; re-run on a dedicated host)
- **Actual:** while another tester ran: `addToCart` 1011 ms (`29bd0978`), `checkoutQuote` 1239 ms (`5c619484`), `createOrder` 964 ms (`a2c53817`). Idle, the same calls take 25-170 ms. Watch only; the load test (P9-L) is the reference.

### UAT-114 A guest without an email cannot pay online
- **Journey:** G-09 · **Persona:** Guest · **Type:** Bug · **Severity:** S2 · **Status:** Fixed in e2750b5 (repro tests; merged-tree full e2e 1325/1325, 2026-12-21)
- **Steps:** guest checkout without `contactEmail`; `POST /payment/guest/initialize` with the order access token.
- **Expected:** the Paystack `authorizationUrl` (the backend sends `guest-order-<id>@<FRONTEND_URL host>` as the email).
- **Actual:** 502 "Internal server error" with no reason. API log: Paystack initialize HTTP 400 "Invalid Email Address Passed". With `FRONTEND_URL` `http://localhost:3001` the placeholder is `…@localhost`, which Paystack refuses; in production every email-less guest payment depends on Paystack accepting the storefront host as a mail domain. The order is placed and its stock reserved, and the guest has no other way to pay (guests pay ONLINE only). A provider rejection is also masked as a generic 502 instead of a reasoned refusal.
- **Evidence:** `dbca9ceb-d932-42fd-a993-e4ed7ad75099` (guest #10126). The same flow with an email answers 201 (#10116).

### UAT-115 The verification email has no link, only a raw token
- **Journey:** C-02 · **Persona:** Customer · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in bccb2ed (repro tests; merged-tree full e2e 2026-12-22)
- **Steps:** sign up; open the `account.email_verification` email (dev outbox).
- **Expected:** a link to the storefront (`FRONTEND_URL/verify-email#token=…`), as the password-reset email has.
- **Actual:** "Use the token below…" and a bare token; the shopper must copy it into a screen a storefront does not normally have.
- **Evidence:** outbox entry at 2026-12-19T00:48:53Z; verify with the copied token `977d0948-f753-49a3-a0c4-7ff441afc3e4`.

### UAT-116 Per-IP limits on guest checkout and account emails are too tight for a shared network
- **Journey:** G-16, C-02, C-04 · **Persona:** Guest, Customer · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in e3b5acf (repro tests; merged-tree full e2e 2026-12-22)
- **Steps:** from one IP, `createGuestCart` 6 times in a minute; or `resendVerificationEmail` 6 times in an hour for different accounts; or `forgotPassword`/`resetPassword` 4 times in an hour for different accounts.
- **Expected:** limits that carrier-grade NAT (usual on Ghana mobile data) or an office Wi-Fi can live with, keyed per cart or account where one exists, and listed in the documentation's rate-limit table.
- **Actual:** the guest checkout resolver's throttle allows 5 a minute per IP for `createGuestCart`, `requestGuestPhoneVerification`, `verifyGuestPhone`, `createGuestOrder`, `requestGuestOrderLink` and `verifyGuestPayment`, so the sixth shopper behind one address gets `TOO_MANY_REQUESTS` `RATE_LIMITED` before adding anything to a cart. `resendVerificationEmail` allows 5 an hour per IP; `forgotPassword` and `resetPassword` 3 an hour per IP besides the per-email limit ("try again in 3274 seconds"). None of these are in `FRONTEND_API_DOCUMENTATION.md`'s rate-limit table.
- **Evidence:** `788547b8-0335-43df-987d-980a4f76668b`, `13b5da20-31fa-4f6d-ad03-bf3e255ca998`.

### UAT-117 A Manager can multiply the cash value of every customer's points
- **Journey:** O-09 · **Persona:** Manager, Owner · **Type:** Security · **Severity:** S3 · **Status:** Fixed in 3783fdb (repro tests; merged-tree full e2e 2026-12-22)
- **Steps:** as Manager with step-up, `updateLoyaltySettings` (`b554dd8d-45aa-401b-9076-950325c87823`: allowed; a no-op value was sent).
- **Expected:** the rates that turn points into money (earn rate, redeem value, maximum share of an order) are an Owner decision, like payment settings and store features, or capped near the current values.
- **Actual:** `loyalty.manage` (Owner and Manager) allows earn 0-100 points per cedi and redeem 1-10,000 points per cedi with up to 100 % of the goods. Setting redeem to 1 makes every outstanding point worth GHS 1 instead of GHS 0.01 for all customers at once (a demo customer's 22,663 points go from GHS 226.63 to GHS 22,663). Audited and stepped up, but nothing stops it. `adjustLoyaltyPoints` has the same holders.
- **Evidence:** bounds in `src/loyalty/loyalty.entities.ts`; `staffRoles`.

### UAT-118 Nobody can reset a staff member's two-factor after a lost phone
- **Journey:** O-05 · **Persona:** Owner, Manager · **Type:** Dead end · **Severity:** S3 · **Status:** Fixed in a5d82fd (repro tests; merged-tree full e2e 2026-12-22)
- **Steps:** look for an operation to reset another user's authenticator or issue new recovery codes.
- **Expected:** the Owner (step-up, audited) resets a staff member's two-factor so they enrol again at next sign-in; a user regenerates their own recovery codes.
- **Actual:** only `startMfaEnrollment`, `confirmMfaEnrollment`, `completeMfaSignIn` and `stepUp` exist. A Manager who loses phone and recovery codes can never use a staff operation again; the Owner's only way out is a new account. An Owner in the same position needs the database.

### UAT-119 Paystack keys are saved without checking them, and the callback may be any http URL
- **Journey:** O-07 · **Persona:** Owner · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 38b1e93 (repro tests; merged-tree full e2e 2026-12-22)
- **Steps:** Owner, step-up, `setPaystackConfig({ secretKey: "sk_test_UAT5fake…" })`, then with `callbackUrl: "http://evil.example.com/cb"`.
- **Expected:** the key is tried against Paystack (a cheap authenticated call) and refused with a reason when rejected, so a typo does not break checkout; the callback is https (http only outside production), ideally on the storefront's host.
- **Actual:** both accepted (`283cb803-0a5e-475c-83ec-623e1af525b6`, `707df8bf-c259-4e1e-8d11-e9034cfa4480`). With a wrong key every online payment fails with 503 `PAYMENT_PROVIDER_MISCONFIGURED` until someone notices; no "test connection". `@IsUrl({ protocols: ['https','http'] })` in `payment-settings.entities.ts`. Restored at once with `removePaystackConfig`.

### UAT-120 The audit trail has no sign-ins and is hard to search
- **Journey:** O-13 · **Persona:** Owner · **Type:** Gap · **Severity:** S4 · **Status:** Fixed in 9981db8 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23)
- **Steps:** `auditLog` filtered as an Owner looks for things.
- **Expected:** staff sign-ins, failed sign-ins and lockouts, sign-outs (time, IP or device); filters that find "store", "update" or an actor by email; a list of entity and action names; an export.
- **Actual:** no authentication events (only `STEP_UP`, `MFA_ENABLE`, `MFA_RECOVERY_CODE_USED`); `entity: "store"` and `action: "update"` return nothing (exact, case-sensitive; `9a88472b-82ea-42eb-bba4-b483b29df9e7`, `3ec8c0c6-32c6-4b1c-96c0-baca0a94260d`); `actorId` needs the user id; no catalogue of the ~45 names; no export. `User` CREATE details hold only `{role, isActive}`, so the created account's email is lost once it is closed and anonymised.

### UAT-121 Saves that change nothing are recorded in the audit trail
- **Journey:** O-13 · **Persona:** Owner · **Type:** Bug · **Severity:** S4 · **Status:** Fixed in 9981db8 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23)
- **Steps:** save a form unchanged (`updateLoyaltySettings` with the current value; an `updateStoreSettings` restore).
- **Expected:** no entry, or one marked as no change.
- **Actual:** 12 of 1,690 entries are `{"changes":{}}` (Variant, Promotion, ShippingZone, Store UPDATE).

### UAT-122 Two staff roles can have the same name
- **Journey:** O-03 · **Persona:** Owner · **Type:** Bug · **Severity:** S4 · **Status:** Fixed in 3783fdb (repro tests; merged-tree full e2e 2026-12-22)
- **Steps:** `createStaffRole` with a new key and the name of an existing role.
- **Expected:** `ALREADY_EXISTS`, as for locations and suppliers (names compared ignoring case).
- **Actual:** accepted (`0186fa72-c956-43dd-92e9-e9fe4fd09f4d`); two roles of the same name in the role picker.

### UAT-123 "Owner only" permissions can go in a custom role without two-factor
- **Journey:** O-03 · **Persona:** Owner · **Type:** Security · **Severity:** S4 · **Status:** Fixed in 3783fdb (repro tests; merged-tree full e2e 2026-12-22)
- **Steps:** Owner creates a role with `audit.view` and `mfaRequired: false`, assigns it to a new account that never enrolled two-factor.
- **Expected:** the catalogue's "(Owner only)" permissions (`audit.view`, `store.features.manage`, `payment.settings.manage`, `store.settings.manage`, `staff.manage`, `jobs.manage`, `customer.data.export`) either cannot be granted, or a role holding one must require two-factor.
- **Actual:** accepted; the account read the whole audit log with a password only (`42005c71-623b-4645-bd9f-06ce4253ffa1`). Step-up operations still need enrolment, but `auditLog`, `updateStoreSettings`, `failedJobs` and `devOutbox` do not. The descriptions say "Owner only", the docs say "can be put in a custom role".

### UAT-124 Old failed jobs cannot be cleared, and the Owner is not told about new ones
- **Journey:** O-12 · **Persona:** Owner · **Type:** Gap · **Severity:** S4 · **Status:** Fixed in 3228e36 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23)
- **Steps:** `failedJobs(queue: MAINTENANCE, first: 100)`.
- **Expected:** dismiss a failed job that no longer matters; an in-app or email alert to `jobs.manage` holders when jobs fail, for a store without Prometheus.
- **Actual:** 38 stale failures (2026-11-27 to 2026-12-17) stay for 30 days (`7195449b-4dcb-4ea6-9be4-a670301731f8`); only retry or wait. Failures reach only the `FailedJobsGrowing` Prometheus rule.

### UAT-125 The store's support phone refuses the local Ghana form
- **Journey:** O-02 · **Persona:** Owner · **Type:** API · **Severity:** S4 · **Status:** Fixed in 3228e36 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23)
- **Steps:** `updateStoreSettings({ supportPhone: "0244123456" })`.
- **Expected:** stored as `+233244123456`, as customer phone fields do (`IsGhanaPhone`).
- **Actual:** `BAD_USER_INPUT` "supportPhone must be a valid phone number in international format" (`0166d28e-2182-459e-bd46-45b4c7f10432`).

### UAT-126 Starting a real store is not documented end to end
- **Journey:** O-01 · **Persona:** Owner · **Type:** Docs · **Severity:** S4 · **Status:** Fixed in 3228e36 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23)
- **Expected:** `.env.example` lists `OWNER_EMAIL`, `OWNER_PASSWORD`, `OWNER_NAME`; a go-live runbook (migrate, bootstrap the Owner, enrol two-factor, store details, address and TIN, Paystack keys, zones and rates, pickup points, taxes, first products, staff); the bootstrapped Owner's email counts as verified.
- **Actual:** the variables appear only in `CLAUDE.md` and the script's comment; `docs/runbooks/` covers backup, Redis loss, migrations and drills only; the Owner is created with `emailVerifiedAt` null. Minor: `rebuildAnalytics` accepts future days and writes empty rows for them (`0c729fef-9241-4325-b666-c041a938ccdf`).

### UAT-127 A signed-out refresh token sent again ends every session of the account
- **Journey:** X-03 · **Persona:** Customer, staff · **Type:** Bug · **Severity:** S3 · **Status:** Fixed in 64b99ac (repro tests; merged-tree full e2e 1325/1325, 2026-12-21)
- **Steps:** sign in twice (sessions A and B); `signOut` A with its refresh token; send A's refresh token to `refreshToken`.
- **Expected:** `UNAUTHENTICATED` for that token; session B unaffected (a second tab or a retry replaying a signed-out token is not theft).
- **Actual:** treated as rotated-token reuse: every refresh token revoked and the generation bumped, so B is signed out too (`24afe442`, `dec85e82`, `acbbdf64`; again `ebf20368`, `bd5289fd`). `UsersRepository.rotateRefreshToken` treats any revoked token as reuse, not only rotated ones. Console test marked `test.fail()`.

### UAT-128 `viewOrder` with an unknown id answers INTERNAL_SERVER_ERROR
- **Journey:** X-09 · **Persona:** All staff · **Type:** Bug · **Severity:** S3 · **Status:** Fixed in 526f91f (repro tests; merged-tree full e2e 1370/1370, 2026-12-23)
- **Steps:** as any staff persona `{ viewOrder(id: "cmuat6notarealid000000000") { id } }` (also a malformed id).
- **Expected:** `NOT_FOUND`.
- **Actual:** `INTERNAL_SERVER_ERROR` "Cannot return null for non-nullable field Query.viewOrder.", reported as a 5xx (`92acf37c-1fed-41a7-8f05-01d652f381cc`, `5e34adca-1e5e-457d-99ec-9e93f2c9e09f`). Console test marked `test.fail()`.

### UAT-129 Brand names are unique only as typed, and stored untrimmed
- **Journey:** X-04 · **Persona:** Manager · **Type:** Bug · **Severity:** S3 · **Status:** Fixed in 4a87612 (repro tests; merged-tree full e2e 1370/1370, 2026-12-23)
- **Steps:** as Manager `createBrand(input: { name: " <existing brand in upper case> " })`.
- **Expected:** `CONFLICT` `ALREADY_EXISTS`, as for categories and stock locations (unique ignoring case and spacing), name trimmed.
- **Actual:** created and stored with the spaces (`5ff1c031`); categories refuse the same (`c6318f19`). Probe brand deleted (`920c523c-605c-4e54-b86c-a6df9dd011c3`). Console test marked `test.fail()`.

### UAT-130 Anyone can lock any account, staff included, out of sign-in
- **Journey:** X-03 · **Persona:** All · **Type:** Security · **Severity:** S3 · **Status:** Fixed in 64b99ac (repro tests; merged-tree full e2e 1325/1325, 2026-12-21)
- **Steps:** 5 wrong passwords for an email within 15 minutes, repeated every 15 minutes.
- **Expected:** a lockout that does not hand an attacker control over a real user's access (counted per email and IP, an extra step, or the right password still accepted from a known device), at least not for the Owner.
- **Actual:** the right password is refused for 15 minutes (`4ae1a8b3`) for any email; per-IP throttles do not stop a distributed attacker. Verified on a test customer only; staff are counted the same way (`SIGN_IN_ATTEMPTS`). Round 1's UAT-026 (no enumeration) holds.

### UAT-131 No notice when an account's password or second factor is locked
- **Journey:** X-10 · **Persona:** Customer, staff · **Type:** Gap · **Severity:** S4 · **Status:** Fixed in 64b99ac (repro tests; merged-tree full e2e 1325/1325, 2026-12-21)
- **Steps:** trigger the second-factor lockout (5 wrong codes, `1b4c4bc5-fc36-49cf-8664-b49cea0a77a1`) or the password lockout; read the dev outbox.
- **Expected:** an `account.security_changed`-style notice, since a second-factor lockout means the password is already known.
- **Actual:** nothing sent.

### UAT-132 `refreshToken` timed out and answered 500 under light load
- **Journey:** X-08 · **Persona:** All · **Type:** Performance · **Severity:** S4 · **Status:** Fixed in 64b99ac (repro tests; merged-tree full e2e 1325/1325, 2026-12-21)
- **Actual:** request `c4e26432-6eb3-4ad6-9ace-28988c225afc` took 7.4 s and failed with Prisma P2028 (interactive transaction limit 5 s) as `INTERNAL_SERVER_ERROR`, while two testers ran. Not reproduced; P2028 appears 7 times in the day's log. A client sees a sign-out for a transient stall; a retryable `SERVICE_UNAVAILABLE` would be better.

### UAT-133 Password operations take 1-3 seconds
- **Journey:** X-08 · **Persona:** All · **Type:** Performance · **Severity:** S4 · **Status:** Fixed in 1e03652 (cost 12 kept; `changePassword` 2 bcrypt operations; threadpool sized to the CPUs: 8 parallel hashes 910 → 582 ms on 16 CPUs; unit tests; e2e auth + user-account 44/44, 2026-12-23)
- **Actual:** idle machine, 20 samples: `signIn` p50 745 / p90 1,155 ms; `changeUserPassword` p50 1,967 / p90 3,237 ms (three bcrypt operations at cost 12). Acceptable for security, but each sign-in holds a CPU for ~0.7 s, which caps sign-in throughput per instance and amplifies UAT-130 floods. Everything else measured is 20-200 ms.

### UAT-134 Every expected refusal is logged twice at error level
- **Journey:** X-09 · **Persona:** Operations · **Type:** Gap · **Severity:** S4 · **Status:** Fixed in a03527d (repro tests; merged-tree full e2e 1370/1370, 2026-12-23)
- **Actual:** `formatError` and `AllExceptionsFilter` both log `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND` and `BAD_REQUEST` refusals at level error; the day's error log is 17 MB (738 "Unauthorized" lines). Real errors drown and a log-based error alert would fire on normal traffic. No emails or phones found in the logs.

### UAT-135 A customer whose payment arrives after cancellation is not told it will be refunded
- **Journey:** C-18, X-07 · **Persona:** Customer · **Type:** Gap · **Severity:** S3 · **Status:** Fixed in 86d9e56 (repro tests; merged-tree full e2e 2026-12-22)
- **Steps:** place an online order (#10172), open the Paystack checkout, cancel the order, then complete the payment (Paystack test card) and `verifyPayment`.
- **Expected:** the customer is told the payment arrived after the cancellation and will be refunded (and again when it is sent); the order shows the payment as taken, awaiting refund.
- **Actual:** the money is captured (12,824.14), a PENDING refund `PAYMENT_NOT_ACCEPTED` is created and staff get `staff.refund_awaiting` (UAT-079 fixed), but the customer gets no message (the dev outbox has only `order.placed` and `order.cancelled` for them), and their `order` reads `status: PAYMENT_REVIEW`, `paymentStatus: CANCELLED` with one PENDING refund, even after staff sent it (`processPendingRefund` → SENDING). "Payment cancelled" while the card was charged invites a support call.
- **Evidence:** `9e1be218-2f42-4c9d-a73e-20237a29db90` (verify), `88ca80d5-2a80-4fcb-b85d-0607063f636d`, `8c3fef60-e7c2-47ce-afe7-8d5e2986c912` (customer view), `1aa2946e-9bd4-4c31-a5d8-729498c0f57c` (sent).

## Round 3: the deployment targets (P12-U.1, 2027-01-01)

**Scope.** The console's Playwright suites and `scripts/release/uat-checks.ts` run against three production-mode stand-ins built by the release drills with `--uat`: the VPS bundle (Ubuntu, Docker, `postgres:16-alpine`, Redis, Caddy HTTPS), and the cPanel zip on MySQL 8.4 and on MariaDB 10.11 (AlmaLinux 8, Apache, Passenger 6.3.1, `STATE_BACKEND=database`); providers stood in for (Paystack, Resend, Hubtel, Cloudinary). Each finding names the environments where it shows.

### UAT-136 Sorting by name puts lowercase names last on every production target
- **Environments:** VPS, cPanel MySQL 8.4, cPanel MariaDB 10.11 (not local development or CI, whose PostgreSQL runs on Debian) · **Journey:** G-04, storefront tags · **Persona:** Guest, Customer, staff · **Type:** Bug · **Severity:** S3 · **Status:** Fixed in 78219d4
- **Steps:** `products(filterArgs: { priceMin: "1000", priceMax: "3000", inStock: true }, sortArgs: { sortBy: NAME, sortOrder: ASC })` on the demo store.
- **Expected:** names in alphabetical order ignoring case: "HP 24MH …", "Infinix Hot 40i", "itel A70", "JBL Flip 6 …".
- **Actual:** "itel A70" comes after "Xiaomi Redmi Note 13". The VPS bundle's `postgres:16-alpine` uses musl, which has no locale collation: `en_US.utf8` compares bytes (`SELECT 'itel' < 'JBL'` is false there). On MySQL/MariaDB `Product.name` (like the other new tables' text columns) is `utf8mb4_bin`. Every list ordered by a name is affected (product NAME sort, the tag, brand and category lists: a leftover "Console …" tag sorts before "back-to-school" on MariaDB).
- **Evidence:** VPS `psql`: `select name from "Product" where name in ('itel A70','JBL Flip 6 Portable Speaker','Xiaomi Redmi Note 13') order by name` → JBL, Xiaomi, itel; `pg_database.datcollate` `en_US.utf8`, server "PostgreSQL 16.15 … musl". MariaDB `information_schema.columns`: `Product.name` `utf8mb4_bin`. Console `tmp/uat/vps/playwright.txt` and `tmp/uat/cpanel-mariadb1011/playwright.txt` (G-04).
- **Fix:** the VPS runs `postgres:16` (Debian, glibc `en_US.utf8`, as dev and CI), `emma.sh deploy` refuses a database the alpine image made and the runbook moves one by dump and restore; on MySQL the product NAME sort and its cursor use `utf8mb4_unicode_520_ci`; the unpaged name lists (categories, sub-categories, tags, taxes, product types, zones, pickup points, customer groups, collections, stock locations, staff roles, riders, export tags) sort in the application (`src/commons/name-order.ts`: case and accents ignored, then id). Repro: e2e `product-search` "sorting by name ignores case" and `tag` "list order" (fail on MySQL 8.4 without the fix, pass on all three databases with it). Left: the paged staff `users` list still sorts by bytes on MySQL.

### Round 3 results: journey × environment (2027-01-01)

Legend: **Pass** in the full run · **Pass (rerun)** failed in the full run, passed alone or as its whole file (load or data an earlier failed test left) · **Stand-in** the Paystack stand-in answers `checkout.paystack.test`, the test expects `.com` · **Prod** expected in production · **Stale test** the console test predates a backend change · **Timing** the test's own timeout · **Limit** a documented MySQL difference · **—** not run. MySQL 8.4's suite result is void (two runs overlapped by mistake); a clean run was skipped for now (Emmanuel, 2027-01-01), so its column holds only the environment checks.

| Area (console suite) | VPS | cPanel MariaDB 10.11 | cPanel MySQL 8.4 |
|---|---|---|---|
| Environment checks (`uat-checks.ts`, 14) | Pass 14/14 | Pass 14/14 | Pass 14/14 |
| Restart, then `--quick` (6) | Pass (compose restart) | Pass (Passenger restart) | Pass (Passenger restart) |
| After a power loss, `--quick` (6) | Pass | Pass | Pass |
| Smoke, storefront, account and cart, my orders, engagement, support, inventory, imports and exports, riders' cash, Owner journeys | Pass | Pass | — |
| Guest: catalogue, slugs, search (G-02, G-03) | Pass (rerun) | Pass; G-03 Limit (no typo tolerance) | — |
| Guest: facets and sort (G-04) | **UAT-136** | **UAT-136** | — |
| Guest: zones and pickup (G-07) | Stale test (town kept as typed leaves its zone) | Stale test | — |
| Guest and customer checkout online (G-09, checkout) | Stand-in | Stand-in | — |
| Customer account and feed (C-01, C-22) | Stale test | Stale test | — |
| Cashier and rider (CA-02) | Stale test (`CASH`) | Stale test | — |
| Counter sale: dev outbox | Prod | Prod | — |
| Personas: Inventory clerk and returns | Stale test (P11-S.4) | Stale test | — |
| Staff screens: catalogue, pricing, store setup, staff, Phase 11 screens, content, purchasing, moderation, returns, M-31 | Pass (rerun) | Pass (rerun) | — |
| Manager: customer by local phone (M-32) | Stale test (`test.fail` after the fix) | Stale test | — |
| Scenarios rows 4-5, 8, 16, 18 | Pass (rerun) | Pass (rerun) | — |
| Scenario row 14 (step-up expiry) | Timing (row 18 proves the expiry) | Pass | — |
| Storefront lists (brands, tags) | Pass (rerun) | UAT-136 (a leftover tag sorts first) | — |
| Security: refusals (X-01), field refusal (X-09), refresh reuse (X-03) | X-01 Pass; X-09, X-03 Stale test | X-01 Pass (rerun); X-09, X-03 Stale test | — |
| Cross-cutting: response budget (X-08) | Pass (rerun) | Pass (rerun) | — |
| Suite totals (full run) | 125 passed, 27 failed, 30 not run | 118 passed, 26 failed, 38 not run | void |

One app finding on the deployment targets: UAT-136. Outputs: backend `tmp/uat/<environment>/` (gitignored).
