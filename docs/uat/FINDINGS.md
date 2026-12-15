# User acceptance findings

Everything found while testing the store as its users would (console phase C11, journeys in the console's `docs/uat/JOURNEYS.md`): bugs, missing capabilities, dead ends, performance, security and API problems. **This is the backlog for backend fix work:** pick open findings by severity, fix them under the normal roadmap rules (repro test first), then mark them `Fixed in <commit>`. It replaces the Open section of the console's `BACKEND-ISSUES.md` (items moved here as UAT-001 to UAT-011 on 2026-12-15; its Fixed section stays there as history).

## How to record a finding

Next free ID: **UAT-012**. Add a row to the index and a section below, in the same turn as the finding. Never renumber.

- **Type:** `Bug` (does the wrong thing) · `Gap` (a real shop would offer it; no operation does) · `Dead end` (a journey or a record gets stuck: no persona can move it on) · `Performance` · `Security` · `API` (errors, contract, ergonomics a client trips over) · `Docs` · `Testability` (blocks testing, not users).
- **Severity:** `S1` blocks a core journey, loses money or data, or exposes data · `S2` a journey needs a workaround or staff intervention, or an important capability is missing · `S3` friction, a minor gap or a slow path · `S4` polish, wording, docs.
- **Status:** `Open` · `Decided: won't fix (<who>, <date>, why)` · `Fixed in <commit>` (verified by re-running the journey).
- Each section: journey ID(s), persona, steps, expected (what a real e-commerce site does), actual, evidence (request id from the console's result view, or the code location), suggested direction (optional).

## Index

| ID | Title | Type | Sev | Persona | Journey | Status |
|---|---|---|---|---|---|---|
| [UAT-001](#uat-001-custom-staff-roles-cannot-be-deleted) | Custom staff roles cannot be deleted | Gap | S3 | Owner | O-03 | Open |
| [UAT-002](#uat-002-storefront-taxonomy-reads-are-public-in-some-forms-and-not-others) | Storefront taxonomy reads are public in some forms and not others | Bug | S3 | Guest | G-02 | Open |
| [UAT-003](#uat-003-activeshippingzones-with-weight-bands-exceeds-the-query-cost-limit) | `activeShippingZones` with weight bands exceeds the query cost limit | Performance | S3 | Guest | G-07 | Open |
| [UAT-004](#uat-004-no-payments-by-order-read) | No payments-by-order read | Gap | S2 | Manager | M-21 | Open |
| [UAT-005](#uat-005-updateshipmentstatusdelivered-on-a-cod-order-has-no-reason) | `updateShipmentStatus(DELIVERED)` on a COD order has no reason | API | S4 | Cashier | CA-04 | Open |
| [UAT-006](#uat-006-documentation-drift) | Documentation drift in `FRONTEND_API_DOCUMENTATION.md` | Docs | S4 | All staff | — | Open |
| [UAT-007](#uat-007-racing-cash-remittances-lose-without-a-reason) | Racing cash remittances lose without a reason | API | S4 | Cashier | CA-06 | Open |
| [UAT-008](#uat-008-a-customer-cannot-see-the-refund-on-their-return) | A customer cannot see the refund on their return | Gap | S3 | Customer | C-25 | Open |
| [UAT-009](#uat-009-userorders-has-no-paging) | `userOrders` has no paging | Performance | S3 | Customer | C-21 | Open |
| [UAT-010](#uat-010-no-query-reads-the-audit-log) | No query reads the audit log | Gap | S2 | Owner | O-11 | Open |
| [UAT-011](#uat-011-provider-only-flows-cannot-be-tested-locally) | Provider-only flows cannot be tested locally | Testability | S2 | All | many | Open |

## Findings

### UAT-001 Custom staff roles cannot be deleted
- **Journey:** O-03 · **Persona:** Owner · **Type:** Gap · **Severity:** S3 · **Status:** Open
- **Steps:** create a custom role, then try to remove it.
- **Expected:** a `deleteStaffRole` for a role no one holds (audited), so test or obsolete roles can be cleaned up.
- **Actual:** no operation (`createStaffRole`, `updateStaffRole` exist); each console e2e run of the staff screens leaves a `CONSOLE_C9A_<n>` role behind.
- **Evidence:** schema.

### UAT-002 Storefront taxonomy reads are public in some forms and not others
- **Journey:** G-02 · **Persona:** Guest · **Type:** Bug · **Severity:** S3 · **Status:** Open
- **Steps:** call `tags`, `tag`, `subCategories`, `subCategory`, `category(id)` and `categories`, `categoryBySlug`, `subCategoryBySlug`, `brands`, `brand`, `brandBySlug` anonymously.
- **Expected:** one rule for storefront taxonomy (all public, as the slug forms are).
- **Actual:** the first group gives `UNAUTHENTICATED`, the second answers. The docs say tags are for signed-in users, so that part may be intended, but `category(id)` needing sign-in while `categories` and `categoryBySlug` are public looks accidental.
- **Evidence:** request `87c0bf87-d06d-4050-89fd-f2171f51f841` (subCategories), `681c449a-3833-4d91-9d2a-0d0b2eede98e` (category).

### UAT-003 `activeShippingZones` with weight bands exceeds the query cost limit
- **Journey:** G-07 · **Persona:** Guest · **Type:** Performance · **Severity:** S3 · **Status:** Open
- **Steps:** one query with `areas`, `rateRules { … weightBands { … } }` for the three seeded zones.
- **Expected:** a storefront reads a zone's delivery prices in one request.
- **Actual:** estimated cost 5551 > 3000, refused. The console splits weight bands into a second query; more areas make it worse.
- **Suggested direction:** list size hints for these small nested lists.
- **Evidence:** request `abe0f06c-6891-4a8c-9d52-f4a8a24500f5`.

### UAT-004 No payments-by-order read
- **Journey:** M-21 · **Persona:** Manager, Support · **Type:** Gap · **Severity:** S2 · **Status:** Open
- **Expected:** staff see an order's payment attempts on the order (`Order.payments` for staff, or `payments(orderId)`).
- **Actual:** no field or query; the console filters `getUserPayment(userId)` client-side, which needs `payment.view` and cannot show a guest order's payments at all.
- **Evidence:** schema.

### UAT-005 `updateShipmentStatus(DELIVERED)` on a COD order has no reason
- **Journey:** CA-04 · **Persona:** Cashier · **Type:** API · **Severity:** S4 · **Status:** Open
- **Steps:** move a COD order's shipment to DELIVERED.
- **Expected:** `BAD_REQUEST` with `extensions.reason` (e.g. `COD_PAYMENT_REQUIRED`) like the other fulfilment refusals.
- **Actual:** `BAD_REQUEST` with a message only.
- **Evidence:** `src/order/shipments.service.ts` near line 173.

### UAT-006 Documentation drift
- **Type:** Docs · **Severity:** S4 · **Status:** Open
- `viewOrder` and `deleteOrder` headers still say "ADMIN, SUPER_ADMIN only"; the policies are `order.view` and `order.manage`.
- The role table in 2.24 is out of date: the Inventory clerk holds 14 permissions, not 6 (also `catalog.export`, `inventory.import`, `inventory.transfer`, `inventory.alerts`, `purchasing.view`, `purchasing.receive`, `order.fulfil`, `order.view`; `order.view` for the clerk comes from migration `20261124000000_order_state_machines` and is documented nowhere); Support holds 6 (also `content.view`); the Manager holds 42, also lacking `payment.settings.manage`, `store.features.manage` and probably `delivery.ride`.
- `setShippingZoneCashOnDelivery` needs `payment.settings.manage` and step-up (Owner); the delivery-zone section does not say so.
- `Order.user` needs `user.view`, so Support and Cashier see only `userId` on orders; worth a line in 2.11.
- 2.12 still calls `getUserPayment`, `payments`, `softDeletePayment`, `restorePayment` "ADMIN only"; the policies are `payment.view` / `payment.manage`. `Payment.paymentMethod` holds the channel (`card`, `mobile_money`, `cash`, `CASH_ON_DELIVERY`), undocumented. `Order.refunds` uses its own status enum (PENDING/REFUNDED), so FAILED refunds do not show there.

### UAT-007 Racing cash remittances lose without a reason
- **Journey:** CA-06 · **Persona:** Cashier · **Type:** API · **Severity:** S4 · **Status:** Open
- **Expected:** the loser of two remittances for the same collections gets `CONFLICT` + `COLLECTION_ALREADY_REMITTED`, as on the normal path.
- **Actual:** `CONFLICT` without `reason` (read in `src/payment/cash/cash.service.ts` near line 97, not exercised).

### UAT-008 A customer cannot see the refund on their return
- **Journey:** C-25 · **Persona:** Customer · **Type:** Gap · **Severity:** S3 · **Status:** Open
- **Expected:** the return shows its refund (amount, status, when), as shops show "refund issued" on the return.
- **Actual:** `CustomerReturn` has no refund; it is visible only through `Order.refunds`.

### UAT-009 `userOrders` has no paging
- **Journey:** C-21 · **Persona:** Customer · **Type:** Performance · **Severity:** S3 · **Status:** Open
- **Expected:** order history pages like the other lists.
- **Actual:** `userOrders` returns every order at once; slows down and grows without bound for regular customers.

### UAT-010 No query reads the audit log
- **Journey:** O-11 · **Persona:** Owner · **Type:** Gap · **Severity:** S2 · **Status:** Open
- **Expected:** staff with a suitable permission list audit entries (entity, action, actor, time, details), so an Owner can answer "who changed this price / refunded this order".
- **Actual:** many mutations write `AuditLog` rows, but no query returns them.

### UAT-011 Provider-only flows cannot be tested locally
- **Journeys:** C-02, C-04, C-05, C-07, C-18, C-30, G-09, G-10, R-02 · **Persona:** all · **Type:** Testability · **Severity:** S2 · **Status:** Open
- **Expected:** every journey can be walked end to end on a developer machine (a dev-only SMS/email outbox readable by staff or a script, and an upload stub), with production unchanged.
- **Actual:** blocked until a provider is configured:

| Blocked | Why | Operations |
|---|---|---|
| Phone verification | SMS (Hubtel) not configured; the code is never visible | `requestPhoneVerification`, `verifyPhone` |
| Guest checkout | Needs a verified guest phone (SMS) | `requestGuestPhoneVerification`, `verifyGuestPhone`, `createGuestOrder`, `POST /payment/guest/initialize`, `verifyGuestPayment` |
| Delivery codes | The code reaches the customer only by SMS; staff can override | `completeMyDelivery`, `completeDelivery` with a code |
| Email verification and password reset | Links go out by email (Resend) | `verifyEmail`, `resetPassword` |
| Online payments | Need Paystack test keys (`setPaystackConfig`) and `PAYSTACK_CALLBACK_URL` at the console's `/payment/callback`; webhooks cannot reach localhost; seeded `DEMO-…` references do not exist at Paystack | `POST /payment/initialize`, `verifyPayment` |
| Social sign-in | Needs a real Google/Facebook token for the configured app | `signInWithGoogle`, `signInWithFacebook` |
| Image uploads | Cloudinary not reachable with the local credentials | `POST /upload/*`, review and return photos |
| Referral reward | The referee's first order must complete: no verified phone (SMS) means no COD, no Paystack means no online payment | `settleOrder` → Referral REWARDED |
