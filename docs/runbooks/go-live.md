# Runbook: starting a real store (go-live)

From an empty production database to a store that takes its first order. Do the steps in order; each names the
operation that does it (GraphQL unless marked REST; details in `FRONTEND_API_DOCUMENTATION.md`). Never run the demo
or development seeds (`npx prisma db seed`, `npm run seed:demo`) against a real store: they invent products and
accounts.

Related: [environments](../roadmap/environments.md) (variables, observability), [backup and restore](backup-and-restore.md),
[zero-downtime migrations](zero-downtime-migrations.md).

## 1. Environment and database

On one Linux server, [deploy on a VPS](deploy-vps.md) does this whole section with two commands from Windows
(`npm run release -- vps`, then `npm run deploy -- vps <user@host>`): environment, migrations, API, worker and nightly
backups. Then continue with §2; `~/emma/emma.sh owner` on the server runs its step 1. On cPanel shared hosting,
[deploy on cPanel](deploy-cpanel.md) does it with one zip extracted through cPanel's screens (MySQL or MariaDB, no
Redis, no Terminal): the application sets itself up at its first start, and `OWNER_EMAIL`, `OWNER_NAME` and
`OWNER_PASSWORD` in its `.env` run §2 step 1.

1. Set the production environment (`.env.example` lists every variable; `NODE_ENV=production` refuses to start without
   `ALLOWED_ORIGINS`, `RESEND_API_KEY` + `RESEND_FROM_EMAIL`, an https `FRONTEND_URL`, the three `CLOUDINARY_*`, and
   rejects placeholder or reused secrets). Generate `MFA_ENCRYPTION_KEY` and `PAYMENT_CONFIG_ENCRYPTION_KEY` as two
   different 64-hex-character keys (`openssl rand -hex 32`) and keep them in the secret store: losing either makes the
   two-factor secrets or the stored Paystack key unreadable. SMS (`HUBTEL_*`) is needed for cash on delivery, guest
   checkout and delivery codes.
2. Create the database, then apply the migrations: `npx prisma migrate deploy`. They create the store row, the system
   staff roles and the default stock location. Check: `npx prisma migrate status` shows nothing pending.
3. Start the API (`ROLE=api`) and at least one worker (`ROLE=worker`, different `METRICS_PORT` if they share a host).
   Check `GET /health/ready` on both. The worker creates the repeatable jobs at startup.
4. Set up backups before taking orders ([backup and restore](backup-and-restore.md)).

## 2. The Owner

1. Put `OWNER_EMAIL`, `OWNER_PASSWORD` and `OWNER_NAME` in the environment of a one-off command (the password follows
   the account rules), then run `npm run bootstrap:owner` (production image:
   `node dist/owner-bootstrap/bootstrap-owner.js`). It creates the Owner and nothing else, with the email counted as
   verified, and is refused once an Owner exists or when the email already has an account (audited
   `BOOTSTRAP_OWNER`). Remove the three variables afterwards.
2. Sign in as the Owner (`signIn`). Every staff operation answers `MFA_ENROLLMENT_REQUIRED` until two-factor is on:
   `startMfaEnrollment`, scan the QR code, `confirmMfaEnrollment` with a code. Store the 10 recovery codes offline.

## 3. Store details

1. `updateStoreSettings`: legal and trading name (the trading name signs every email), `businessAddress`, `tin` and
   `vatRegistered` (a VAT-registered store needs its TIN), `pricesIncludeTax`, `supportEmail`, `supportPhone` (any
   Ghana form, stored as +233...). These appear on receipts and invoices.
2. Logo: REST `POST /store/logo`.
3. `taxes`: `createTax` for each rate that applies (step-up), if VAT registered.
4. Store features: check `storeFeatures`; switch off what the store does not offer with `setStoreFeature` (step-up).

## 4. Payments

1. Paystack: `setPaystackConfig` with the live secret key (checked with Paystack before it is saved) and the
   storefront's https callback URL (step-up). Point the Paystack dashboard's webhook URL at `POST /payment/webhook` on the API.
2. `updatePaymentMethods`: card, mobile money, cash on delivery on or off.
3. Cash on delivery: `updateCodRiskSettings` (open orders per phone, order total cap) and the blacklist if needed.
4. Make one small real card payment and refund it before opening the store.

## 5. Delivery and pickup

1. Stock locations: the default exists; add shops or warehouses with `createStockLocation`.
2. Zones: `createShippingZone` with its regions, towns and areas; `createRateRule` per zone and service level (step-up),
   weight bands and `freeAbove` if offered; `setShippingZoneFulfilmentLocations` when stock ships from more than the
   default location; `setShippingZoneCashOnDelivery` per zone.
3. Delivery slots and closures (`createDeliverySlot`), if standard delivery is booked by slot.
4. Pickup points: `createPickupLocation` with region, contact phone, opening hours;
   `setPickupLocationFulfilmentLocations`.

## 6. Catalogue and stock

1. Taxonomy: categories, sub-categories, brands, tags, product types with their attributes and return policy.
2. Products: one by one (`createProduct`, `createVariant`) or by file (REST `POST /imports/products`, then
   `applyProductImport`). Products start DRAFT; publish with `setProductStatus`.
3. Opening stock: `adjustVariantStock` with reason `FOUND`/`CORRECTION`, a stock import (`POST /imports/stock`), or a
   purchase order received with `receivePurchaseOrder` (records the cost). Opening costs: `setVariantCost`.
4. Storefront content: homepage sections, banners, collections, content pages (returns policy, terms, privacy).

## 7. Staff

1. Create each account with `createUser`, then give it a role with `assignStaffRole` (Manager, Inventory clerk,
   Cashier, Support, Rider, or a custom role from `createStaffRole`). Owners and Managers must enrol two-factor at
   first sign-in.
2. Jobs and alerts: `jobs.manage` holders (the Owner) are emailed when background jobs fail; `payment.alerts` holders
   get disputes and cash shortfalls, `order.fulfil` holders failed deliveries, `inventory.alerts` holders low stock.

## 8. Before opening

- Place a test order end to end (delivery and pickup), cancel it, and check the emails and SMS.
- `auditLog` shows the set-up; `failedJobs` per queue is empty.
- Metrics and alerts are scraped ([environments](../roadmap/environments.md) → Observability); without Prometheus, the
  failed-job emails and `failedJobs` are the signal.
