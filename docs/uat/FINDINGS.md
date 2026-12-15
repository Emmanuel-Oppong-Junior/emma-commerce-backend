# User acceptance findings

Everything found while testing the store as its users would (console phase C11, journeys in the console's `docs/uat/JOURNEYS.md`): bugs, missing capabilities, dead ends, performance, security and API problems. **This is the backlog for backend fix work:** pick open findings by severity, fix them under the normal roadmap rules (repro test first), then mark them `Fixed in <commit>`. It replaces the Open section of the console's `BACKEND-ISSUES.md` (items moved here as UAT-001 to UAT-011 on 2026-12-15; its Fixed section stays there as history).

## How to record a finding

Next free ID: **UAT-025**. Add a row to the index and a section below, in the same turn as the finding. Never renumber.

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
| [UAT-012](#uat-012-products-cannot-be-sorted-by-price-rating-or-popularity) | Products cannot be sorted by price, rating or popularity | Gap | S2 | Guest | G-04 | Open |
| [UAT-013](#uat-013-a-guest-order-cannot-be-found-without-its-link) | A guest order cannot be found without its link | Dead end | S2 | Guest | G-10 | Open |
| [UAT-014](#uat-014-carts-carry-no-totals) | Carts carry no totals | Gap | S3 | Guest, Customer | G-08 | Open |
| [UAT-015](#uat-015-stock-and-coupon-refusals-have-no-reason-code) | Stock and coupon refusals have no reason code | API | S3 | Guest, Customer | G-08, G-11 | Open |
| [UAT-016](#uat-016-no-related-products-on-a-product) | No related products on a product | Gap | S3 | Guest | G-05 | Open |
| [UAT-017](#uat-017-no-content-pages-for-terms-privacy-returns-or-faq) | No content pages for terms, privacy, returns or FAQ | Gap | S3 | Guest, Owner | G-13 | Open |
| [UAT-018](#uat-018-internal-stock-settings-are-readable-anonymously) | Internal stock settings are readable anonymously | Security | S4 | Guest | G-05 | Open |
| [UAT-019](#uat-019-a-success-after-a-declined-attempt-is-ignored-customer-charged-order-unpaid) | A success after a declined attempt is ignored: customer charged, order unpaid | Bug | S1 | Customer | C-18 | Open |
| [UAT-020](#uat-020-verifypayment-on-a-settled-attempt-is-a-500) | `verifyPayment` on a settled attempt is a 500 | Bug | S2 | Customer, Guest | C-18 | Open |
| [UAT-021](#uat-021-the-example-paystack-callback-url-is-a-404) | The example Paystack callback URL is a 404 | Bug | S3 | Customer, Guest | C-18 | Open |
| [UAT-022](#uat-022-payment-initialize-returns-the-raw-order-row) | `POST /payment/initialize` returns the raw order row | API | S4 | Customer | C-18 | Open |
| [UAT-023](#uat-023-a-refunded-payment-still-shows-captured-to-the-customer) | A refunded payment still shows CAPTURED to the customer | Gap | S3 | Customer | C-18 | Open |
| [UAT-024](#uat-024-paystack-refunds-are-recorded-processed-while-paystack-still-has-them-pending) | Paystack refunds are recorded PROCESSED while Paystack still has them pending | Gap | S2 | Customer, Manager | C-18 | Open |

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
- **Evidence:** request `abe0f06c-6891-4a8c-9d52-f4a8a24500f5`; still refused 2026-12-15 (cost 3431, request `d6ead14c-4416-4e4f-81e5-a6a57df7e570`, G-07).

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

### UAT-012 Products cannot be sorted by price, rating or popularity
- **Journey:** G-04 · **Persona:** Guest, Customer · **Type:** Gap · **Severity:** S2 · **Status:** Open
- **Steps:** `products(sortArgs: { sortBy })` on any listing or search.
- **Expected:** "Price: low to high / high to low", "Top rated" and "Best selling" (or "Popular"), the sorts every shop offers on a listing.
- **Actual:** `ProductSortField` has only CREATED_AT, NAME, RELEVANCE, UPDATED_AT. A shopper on a budget cannot order phones by price; `Product.rating` exists but cannot be sorted on.
- **Suggested direction:** PRICE (on the lowest active variant price, the value the price filter already uses) and RATING in the search adapter's keyset cursor; popularity from the analytics rollups.
- **Evidence:** schema 2026-12-15.

### UAT-013 A guest order cannot be found without its link
- **Journey:** G-10 · **Persona:** Guest, Support · **Type:** Dead end · **Severity:** S2 · **Status:** Open
- **Steps:** place a guest order; lose the SMS/email with the `guest-order#token=` link; try to see the order or pay for it later.
- **Expected:** a "track your order" form (order number + the phone or email used), or staff can resend the link.
- **Actual:** `guestOrder(orderAccessToken)` is the only way in, and no operation resends the link (the schema has no guest lookup, CLAUDE.md: "No guest tracking lookup"). An unpaid online guest order then expires with nobody able to finish paying; a paid one can be tracked only by phoning the shop, whose staff cannot send the link either.
- **Suggested direction:** `requestGuestOrderLink(orderNumber, phone)` that re-sends the link by SMS to the verified phone (no enumeration: same answer whether found or not), and a staff "resend guest link" on the order.

### UAT-014 Carts carry no totals
- **Journey:** G-08 (and C-11) · **Persona:** Guest, Customer · **Type:** Gap · **Severity:** S3 · **Status:** Open
- **Steps:** `guestCart` / `cart`.
- **Expected:** a cart page shows each line's price after promotions and the subtotal and savings, before the shopper picks delivery.
- **Actual:** `Cart`/`GuestCart` items have only `quantity`, `originalPrice` and the variant (whose `discountedPrice` ignores cart-level promotions, e.g. the extra cart DISCOUNT of -1349.91 in the evidence). The only priced view is the checkout quote, which needs a fulfilment choice: the console asks for a PICKUP quote with a made-up pickup point to show a cart summary.
- **Evidence:** request `d99235bf-141d-4e36-b7ec-47d047e00018` (PICKUP quote used as a cart summary).
- **Suggested direction:** a `Cart.summary` (the engine without delivery: lines, adjustments, subtotal, discount, tax).

### UAT-015 Stock and coupon refusals have no reason code
- **Journey:** G-08, G-11 · **Persona:** Guest, Customer · **Type:** API · **Severity:** S3 · **Status:** Open
- **Steps:** add more units than available; quote with an unknown coupon.
- **Expected:** a `reason` a client can branch on (e.g. `INSUFFICIENT_STOCK` with the available quantity; `COUPON_NOT_FOUND`), like the delivery and COD refusals.
- **Actual:** `BAD_REQUEST` "Cannot add 15 of "Samsung Galaxy S24" (EE-GALAXY-S24-1) to cart; only 8 in stock" without reason (the 15 counts the 2 already in the cart, which the user did not type); unknown coupon is `NOT_FOUND` "Coupon code "NOPE123" not found" without reason, so a client cannot tell it from a missing cart.
- **Also:** an expired coupon ("This coupon has expired") and a used-up one ("This coupon has reached its usage limit") are `BAD_REQUEST` without reason, while the account-only refusal has `COUPON_NEEDS_ACCOUNT`. A code pasted with spaces (`" CONSOLE50 "`) is "not found" although lower case works: the code is upper-cased but not trimmed.
- **Evidence:** requests `fdaa52b9-9a63-40bd-ad7b-36fdf153790f` (stock), `ad77ad83-11eb-4ce3-b2f6-1e39aa27429b` (unknown), `7e8a24bb-d670-44c0-bf1a-4665cae6edaf` (expired), `86e4e28a-6e68-433e-8cf0-440180a6f416` (used up), `52a72416-f83c-4aa2-b562-02386294cc2d` (spaces). More cases go here from X-09.

### UAT-016 No related products on a product
- **Journey:** G-05 · **Persona:** Guest, Customer · **Type:** Gap · **Severity:** S3 · **Status:** Open
- **Expected:** "You may also like" / "Frequently bought together" / accessories for a product (staff-curated or rule-based), a standard product-page block and a main cross-sell lever (a phone page offering its case and charger).
- **Actual:** `Product` has no related, accessory or recommendation field; a storefront can only show the same category's products.

### UAT-017 No content pages for terms, privacy, returns or FAQ
- **Journey:** G-13 · **Persona:** Guest, Owner · **Type:** Gap · **Severity:** S3 · **Status:** Open
- **Expected:** the Owner publishes and edits Terms, Privacy (Data Protection Act), Returns, Delivery, FAQ and About pages, reachable by path.
- **Actual:** content has collections, banners, homepage sections and redirects only; `resolvePath('/terms')` etc. give null. The only free text is a homepage RICH_TEXT section, so policy text has to live in frontend code and changes need a deploy.
- **Suggested direction:** a `ContentPage` (slug/path, title, markdown via the RICH_TEXT rules, schedule), read publicly by path.

### UAT-018 Internal stock settings are readable anonymously
- **Journey:** G-05 · **Persona:** Guest · **Type:** Security · **Severity:** S4 · **Status:** Open
- **Steps:** anonymously select `Variant.lowStockThreshold`, `Product.totalStock`, `trackSerials`, `serialFormat` on a public product.
- **Expected:** staff-only, like `onHand`, `reserved`, `stockLevels` and `costPrice` (which are refused).
- **Actual:** returned (e.g. `lowStockThreshold: 3`, `totalStock: 18`). Low impact (`Variant.available` is public by design), but the reorder threshold is store-internal.
- **Evidence:** request `cc824749-d9b0-4eba-bb20-402f39668dd5`.

### UAT-019 A success after a declined attempt is ignored: customer charged, order unpaid
- **Journey:** C-18 · **Persona:** Customer · **Type:** Bug · **Severity:** S1 · **Status:** Open
- **Steps:** customer order (pickup, ONLINE, CARD), `POST /payment/initialize`, on Paystack's test checkout pick "Declined"; `verifyPayment` → attempt FAILED (correct). On the same Paystack page click "Retry with test details" and pay with "Success" (same reference). Call `verifyPayment` again (the webhook takes the same path).
- **Expected:** Paystack captured the money on that reference, so the attempt moves to CAPTURED and the order to CONFIRMED (or, at least, the payment is flagged for review/refund).
- **Actual:** the attempt stays FAILED, the order stays PLACED/unpaid and will expire after `UNPAID_ORDER_EXPIRY_HOURS` (1 h) while the customer has paid; `verifyPayment` returns a 500 (UAT-020). The sweep only checks open attempts, so nothing catches it until the next day's provider diff (if that reports it). Paystack's checkout offers the retry on the same reference to every declined customer, so this is a normal path, not an edge case.
- **Evidence:** order #10158 (`cmxof2vos000eik4d9wc63u4f`), request `06ea858c-5b4a-4573-a0c6-37a41607a896`. Webhook path confirmed with a tunnel (2026-12-15): order #10162 declined, `verifyPayment` → FAILED, retry with Success; Paystack's `charge.success` webhook arrived (request `cb7ac81c-6ef3-4fab-9fb0-6119fff98f8f`), the worker logged "Webhook processed" and the order stayed PLACED / payment FAILED: no warning, no review flag, and the event counts as processed, so it is never retried.
- **When it happens:** a decline alone sends no webhook and leaves the attempt PENDING, so a retry within minutes settles normally (#10161). The attempt must be FAILED first: by `verifyPayment` (a storefront checking the payment, or the customer reloading the callback) or by `payments.sweep` once the attempt is 15 minutes old; a customer who comes back to the Paystack page after that and retries is charged for an unpaid order. Likely cause: `PaymentRepository.settleAttempt` returns non-open attempts unchanged and its conditional update moves only PENDING/CANCELLED attempts; a FAILED attempt needs a FAILED → CAPTURED path (the transition table and the late-payment rules decide whether it confirms or goes to review).

### UAT-020 `verifyPayment` on a settled attempt is a 500
- **Journey:** C-18 · **Persona:** Customer, Guest · **Type:** Bug · **Severity:** S2 · **Status:** Open
- **Steps:** pay an order (mobile money, Paystack test), `verifyPayment(reference)` → CAPTURED, order CONFIRMED. Call `verifyPayment` with the same reference again (a reload of the payment callback page does exactly this). Same with a FAILED attempt.
- **Expected:** the docs: "Verifying an attempt that is already `COMPLETED` or `FAILED` returns it unchanged (safe to repeat)".
- **Actual:** `INTERNAL_SERVER_ERROR` "Cannot return null for non-nullable field Payment.order." A customer who reloads the confirmation page sees an error after paying.
- **Evidence:** order #10159 (repeat call), request `06ea858c-5b4a-4573-a0c6-37a41607a896` (FAILED attempt). Likely cause: the already-settled path of `settleAttempt` returns the record without the order relation (`WITH_ORDER` is only on the update path).

### UAT-021 The example Paystack callback URL is a 404
- **Journey:** C-18 · **Persona:** Customer, Guest · **Type:** Bug · **Severity:** S3 · **Status:** Open
- **Steps:** set the Paystack test key with `.env.example`'s `PAYSTACK_CALLBACK_URL=http://localhost:3000/payment/callback`; pay on Paystack.
- **Expected:** Paystack sends the customer back to a page that verifies the payment and shows the order (the storefront's callback page).
- **Actual:** the customer lands on the API, which has no such route: a JSON 404 page. The payment is only settled later by the webhook or the 15-minute sweep. The callback should default to `FRONTEND_URL` + a documented path (and the per-store config should say the same).
- **Evidence:** orders #10157, #10159 (browser on `localhost:3000/payment/callback?trxref=…&reference=…` → 404).

### UAT-022 `POST /payment/initialize` returns the raw order row
- **Journey:** C-18 · **Persona:** Customer · **Type:** API · **Severity:** S4 · **Status:** Open
- **Steps:** `POST /payment/initialize` for an online order.
- **Expected:** the authorization URL, reference and a documented payment shape (money as `{ amount: "59.00", currency }`).
- **Actual:** the response embeds the whole database order row, internal columns included (`stockLocationId`, `codPhone`, `deleted`, …), and the amount as `"59"`. Internal fields leak to the customer and the shape follows the table, not the API.
- **Evidence:** order #10157 initialize response (2026-12-15 08:02 UTC).

### UAT-023 A refunded payment still shows CAPTURED to the customer
- **Journey:** C-18 · **Persona:** Customer · **Type:** Gap · **Severity:** S3 · **Status:** Open
- **Steps:** staff refund an online order fully through Paystack (two `refundOrder` calls, GHS 20 + 39; both PROCESSED with a Paystack reference); the customer reads `getMyPayments`.
- **Expected:** the payment shows it was refunded (status or refunded amount), like `Order.paymentStatus` does (REFUNDED).
- **Actual:** `getMyPayments` still says `status: CAPTURED`, amount 59.00, no refund. Related: UAT-008 (no refund on the customer's return).
- **Evidence:** order #10159, request `4eed7b73-5f4b-4fe4-b00b-4f33a73d2483`.

### UAT-024 Paystack refunds are recorded PROCESSED while Paystack still has them pending
- **Journey:** C-18 · **Persona:** Customer, Manager · **Type:** Gap · **Severity:** S2 · **Status:** Open
- **Steps:** Manager `refundOrder` on a paid Paystack order (full GHS 59), with the webhook URL reachable (tunnel).
- **Expected:** the refund stays SENDING/pending until Paystack confirms it (`refund.processed`), and a `refund.failed` moves it to FAILED for staff to act on; the customer is told "Refund sent" only once it is sent.
- **Actual:** `refundOrder` returns PROCESSED as soon as Paystack accepts the request (`PaystackAdapter.refund` returns the refund id; the status is never read), the PaymentIntent moves to REFUNDED and the customer gets "Refund sent" at once. Paystack's `refund.pending` webhook a second later is "stored without processing (not a settling or dispute event)", and so would be `refund.processed` / `refund.failed`. A refund Paystack later fails is never noticed: the books say refunded, the customer has no money and was told it was sent.
- **Evidence:** order #10160, refund `cmxoggp66002eik4dzodaoyv1` (Paystack refund 19642845), webhook request `5286c700-ff43-47bb-8ba9-30054a136f85`; Paystack's `refund.processed` for the same refund arrived 17 minutes later (09:01 UTC), also stored without processing.
