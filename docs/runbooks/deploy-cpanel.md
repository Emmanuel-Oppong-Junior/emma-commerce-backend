# Runbook: one store on cPanel shared hosting

From a Windows machine with this repository to a store on a cPanel host, with cPanel's screens only: no Terminal, no
SSH. Passenger runs the API and the background work as one Node.js process, MySQL or MariaDB holds the data, the
background jobs and the short-lived state, and there is no Redis
([ADR-0019](../roadmap/ADRs/0019-shared-hosting-runtime.md)). `npm run release -- cpanel` builds one zip
(`scripts/release/`); you extract it into the Node.js application's folder with File Manager, and the application sets
itself up at its first start and after every update (`src/cpanel/first-start.ts`): it writes `.env`, checks the
database, makes its secrets, applies the migrations (a backup first on updates), installs the database guards where
the host allows and creates the first Owner. Meanwhile it answers 503 with the reason.

Related: [go-live](go-live.md) (setting up the store once it runs), [deploy on a VPS](deploy-vps.md) (for a store that
outgrows shared hosting), [zero-downtime migrations](zero-downtime-migrations.md).

## What runs on the host

| Part | Where | Notes |
|---|---|---|
| The application | Passenger (Setup Node.js App), Node 24 | One process holds the API, the outbox relay, the job runner and the schedules (`ROLE=all`). Passenger may start a second one under load. |
| Database | MySQL 8.0+ or MariaDB 10.6+ from cPanel → MySQL Databases | Also holds the background jobs (`BackgroundJob`, `JobSchedule`) and the short-lived state (`StateEntry`: sessions ended, codes, rate limits). |
| Keep-alive | A cPanel cron job every 5 minutes | Requests `/health/live`, so Passenger rarely stops the idle process; while it is stopped, due jobs wait. |
| Backups | `backups/` in the application folder, and cPanel's own backups | Before an update's migrations the app dumps the database (where the host has `mysqldump`). |

Not on shared hosting: Redis, the metrics listener, CDN purges and the dev outbox (ADR-0019 rule 4). Search runs on
MySQL's full-text index, with the differences [ADR-0018 §8](../roadmap/ADRs/0018-database-portability.md) lists.

The application folder (here `~/emma-api`; any folder outside `public_html`):

```
~/emma-api/
  app.js            Passenger's startup file, from the zip: starts releases/<that zip's release>/app.js
  package.json      from the zip ("type": "commonjs", no dependencies)
  releases/         one folder per release extracted, each with its own node_modules
  tmp/restart.txt   from the zip; Passenger restarts the application when it changes
  .env              settings and secrets, mode 600: the app writes it at its first start
  backups/          database dumps taken before updates, mode 700, the newest 5
  node_modules      Setup Node.js App's link into ~/nodevenv; unused, left alone
```

Why this layout: every step is an Extract. A zip holds its release folder, then the root `app.js` naming that folder,
then `tmp/restart.txt`; File Manager extracts in that order, so the root `app.js` switches to a release only once the
release is complete, and Passenger restarts into it at the next request. An older release's folder stays, so a
rollback is extracting the older zip again (or editing `app.js` to name the older folder). Each release brings its own
`node_modules`, so Setup Node.js App's `node_modules` link, which it refuses to see replaced by a folder, is never
touched; and there is no `current` link, which File Manager cannot make.

## Host requirements

- **cPanel with Setup Node.js App** (CloudLinux's Node.js Selector; cPanel's Application Manager works the same way)
  offering **Node 24** (CloudLinux `alt-nodejs24`, cPanel `ea-nodejs24`). The bundle is built and drilled for Node 24.
- **MySQL 8.0+ or MariaDB 10.6+.** Drilled on MySQL 8.4 and MariaDB 10.11.
- **Cron jobs.** No Terminal or SSH needed.
- **Resources:** one process takes about 300 MB of memory and 11 threads (drilled); a release extracted takes about
  530 MB and 25,000 files (inodes); keep the current and the previous one. A plan with 1 GB of memory for the account
  and 100,000 inodes is comfortable for a small shop.
- **`mysqldump` on the host** for the automatic backup before each update (cPanel hosts have it); without it the app
  logs a warning and you take the backup yourself (cPanel → Backup) before extracting an update.
- **Outbound HTTPS** to Paystack, Resend, Cloudinary and Hubtel.
- Hosts running **LiteSpeed** instead of Apache start Node.js apps with LiteSpeed's own loader, not Passenger: not
  drilled, so check the client address there (§7).

## 1. Build a release (Windows, repository root)

```powershell
npm run release -- cpanel                # AlmaLinux 8 build; refused while the working tree has uncommitted changes
npm run release -- cpanel --alma 9       # the same on AlmaLinux 9
npm run release -- cpanel --allow-dirty  # test builds only; the tag ends in -dirty
```

It builds inside an AlmaLinux container (CloudLinux's base) with Node 24 from nodejs.org, so bcrypt, sharp and
Prisma's schema engine are the Linux ones the host runs, and writes one file, `release\emma-backend-<tag>-cpanel.zip`
(tag: UTC `YYYYMMDD-HHMM-<commit>`), about 145 MB. Its top level: `releases/emma-backend-<tag>-cpanel/` (`dist/` built
for MySQL, production `node_modules/` with the Prisma CLI and its schema engines for OpenSSL 1.1 and 3, so one zip
serves CloudLinux 8 and 9, `prisma/mysql/`, `prisma.mysql.config.ts`, `app.js`, `check-host.sh`, `package.json`,
`RELEASE.json`, `README.txt`), `app.js`, `package.json` and `tmp/restart.txt`. Never a `.env`. `npm run deploy --
cpanel` only points here: a cPanel deploy is an upload.

## 2. Database and user

cPanel → **MySQL Databases**:

1. Create a database, e.g. `shop` (cPanel names it `<account>_shop`).
2. Create a user, e.g. `api`, with a password from the generator. Keep the password for `DATABASE_URL`.
3. **Add User To Database** with **ALL PRIVILEGES**. They include `TRIGGER`, which the database guards need (§6).

## 3. Create the Node.js application

cPanel → **Setup Node.js App** → **Create Application**:

| Field | Value |
|---|---|
| Node.js version | 24 (the newest 24.x offered) |
| Application mode | Production |
| Application root | `emma-api` |
| Application URL | the API's address, e.g. `api.myshop.com` (create that subdomain first, in cPanel → Domains) |
| Application startup file | `app.js` |
| Passenger log file | `/home/<account>/emma-api/passenger.log` (where the app's log lines go) |
| Environment variables | none (the 503 asks for `NODE_OPTIONS` when the host needs it, §6) |

Create it. It adds a sample `app.js` and a `node_modules` link into its own environment: the zip replaces the sample,
and the link stays. Never press **Run NPM Install**: the release's packages are already built.

## 4. Keep-alive cron job

cPanel → **Cron Jobs** → Add New Cron Job: Common Settings **Once Per Five Minutes** (`*/5 * * * *`), command:

```bash
curl -fsS --max-time 60 https://api.myshop.com/health/live >/dev/null 2>&1
```

Passenger stops an application nobody has requested for a while (its idle time, set by the host) and starts it on the
next request. While it is stopped, emails, scheduled jobs and the outbox wait in the database; they run when it starts
again. Paystack's webhooks are requests, so they start it themselves. Add the job before the first start: Passenger may
otherwise stop the process in the middle of the first migrations. If the host allows only a longer interval, use its
shortest.

## 5. Upload and extract

cPanel → **File Manager**: Settings (top right) → tick **Show Hidden Files (dotfiles)**. Open `emma-api`, **Upload** the
zip, select it, **Extract** into `/home/<account>/emma-api` (it replaces the sample `app.js`), then delete the zip.

Passenger restarts the application at the next request. Open `https://api.myshop.com/health/ready`: it answers 503
`SETUP_FAILED` at the `settings` step, naming the values to fill in, and the application folder now holds `.env`
(mode 600), written from the template.

## 6. Settings, then the first start

File Manager → select `.env` → **Edit**, and fill in its empty values:

| Variable | Value |
|---|---|
| `DATABASE_URL` | `mysql://<account>_api:<password>@localhost:3306/<account>_shop?connectionLimit=5`; on MySQL 8 add `&allowPublicKeyRetrieval=true`. Percent-encode special characters in the password: `@` `%40`, `:` `%3A`, `/` `%2F`, `#` `%23`, `?` `%3F`, `%` `%25`. Each Passenger process opens up to `connectionLimit` connections; setup refuses a pool the user's connection limit cannot hold and names a size that fits. |
| `OWNER_EMAIL`, `OWNER_NAME`, `OWNER_PASSWORD` | the store's first Owner, created while the store has none (the email counts as verified). A password holding `#` goes in double quotes, `OWNER_PASSWORD="..."`: unquoted, `#` starts a comment. |
| `FRONTEND_URL`, `ALLOWED_ORIGINS` | the storefront's `https://` address |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | from resend.com, with the sender's domain verified there |
| `CLOUDINARY_*` | from the Cloudinary console |
| `GOOGLE_*`, `FACEBOOK_*` | the OAuth apps; the API requires all four, any non-placeholder values without that sign-in |
| `HUBTEL_*` (optional) | SMS: cash on delivery, guest checkout and delivery codes need it; remove the `#` of all three |
| `SENTRY_DSN` (optional) | error tracking |

Leave the five secrets at the end empty: the app makes them. Save, then Setup Node.js App → **Restart** (the app reads
`.env` when it starts).

The first start then runs these steps in order; each request meanwhile gets 503 with `reason` `SETUP_IN_PROGRESS` and
the `step`, or `SETUP_FAILED` with the step, the error and what to do (also in the log), while `/health/live` answers
200. A failed step changes nothing after it, and nothing runs in the background, until you fix it and restart.

| `step` | What the app does | When it fails there |
|---|---|---|
| `runtime` | Checks that WebAssembly memory can be reserved under the account's limits (Prisma needs it), that the mode is production and that the folder is outside `public_html` | Add the environment variable `NODE_OPTIONS=--disable-wasm-trap-handler` in Setup Node.js App (Node reads it before the app starts, so not in `.env`); choose Production; move the app out of `public_html` |
| `settings` | Reads `.env`: `DATABASE_URL` first, then every value you supply, then the full startup validation | Fill in or correct the values named in `missing` |
| `database` | Connects and checks, before changing anything: the server's version, the user's privileges, the connection limits against `connectionLimit`, `max_allowed_packet`, whether triggers will be allowed (binary logging, `log_bin_trust_function_creators`, `TRIGGER`) | Fix it in MySQL Databases or `DATABASE_URL`. An unreachable server is retried every 15 s by itself |
| `lock` | One process sets up at a time; another one waits here | (waits) |
| `settings` | Makes `JWT_SECRET`, `JWT_REFRESH_SECRET`, `JWT_RESET_SECRET`, `MFA_ENCRYPTION_KEY` and `PAYMENT_CONFIG_ENCRYPTION_KEY` (64 hex characters each) into `.env`, once, while the database is still empty; never replaces one | Secrets missing while the database holds a store: put back your copy of `.env` |
| `backup` | Before an update's migrations: `mysqldump` into `backups/emma-<time>-before-<tag>.sql.gz` (mode 700, checked complete, the newest 5 kept) | Disk space or the user's rights; nothing was migrated |
| `migrate` | Applies the release's migrations (`prisma migrate deploy`, from the release, under the database's lock) | See "When setup fails" below |
| `guards` | Installs the database guard triggers of `prisma/mysql/guards.sql`, all or none | Never fails setup: a host that refuses triggers (binary logging without `log_bin_trust_function_creators`, or no `TRIGGER` privilege) gets a warning in the log, and the application still checks every rule itself; only the database's second line of defence is missing ([ADR-0018 §6](../roadmap/ADRs/0018-database-portability.md)). Each start tries again, so granting `TRIGGER` (MySQL Databases) or the host setting the variable, then Restart, installs them |
| `owner` | Creates the first Owner from `OWNER_*` while the store has none, audited `BOOTSTRAP_OWNER` | Correct `OWNER_*` |
| `start` | Starts the application and the background work, then `/health/ready` answers 200 | See the log |

In the drill (a busy Docker host) the first start took about 3 minutes on MariaDB 10.11 and 5 on MySQL 8.4, most of
it the migrations; an update with one migration about 30 seconds.

Then:

1. **Back `.env` up**: File Manager → Download, into a password manager, and keep that copy with your backups but
   apart from the database dumps (cPanel's full backups hold it too, with the rest of the home folder). Without its
   `MFA_ENCRYPTION_KEY` and `PAYMENT_CONFIG_ENCRYPTION_KEY` no backup can be used as it was. Never change the five
   secrets once the store runs.
2. Sign in as the Owner, then continue with [go-live](go-live.md) §2 step 2 (two-factor) and the sections after it.
3. Remove `OWNER_PASSWORD` from `.env` (the log reminds you at each start while it is set) and Restart.

## 7. Check the client address

Every per-IP rate limit keys on the client address the app sees. Passenger hands each request on as if from
127.0.0.1 and adds the address the web server saw as the last `X-Forwarded-For` entry, which `TRUST_PROXY=loopback`
takes (drilled; a client's own `X-Forwarded-For` is ignored). Check it once: sign in as the Owner, then read the
newest `SIGN_IN` entry of `auditLog`: its `ip` must be your own public address. If it shows the host's address or
Cloudflare's (a proxy that is not on loopback), set `TRUST_PROXY=2` in `.env` (Cloudflare in front of the host),
Restart, and check again.

## Updates

1. On Windows: `npm run release -- cpanel`.
2. File Manager: Upload the new zip into `emma-api` and Extract it there, then delete the zip.
3. The application restarts by itself at the next request (the zip's `tmp/restart.txt`), or press Restart.

The new release backs the database up, applies its migrations and starts; until then every request gets 503
`SETUP_IN_PROGRESS` (an update without migrations takes seconds). Unlike on a VPS, the previous release stops serving
when Passenger restarts, so the store is unavailable while the migrations run: update outside busy hours. Write
migrations by the [zero-downtime rules](zero-downtime-migrations.md) anyway, so a rollback can run on the newer
schema. When a release needs a new variable, the 503 names it: add it to `.env` and Restart.

Delete old release folders in `releases/` with File Manager to free space and inodes; keep the previous one.

**Changing `.env`** (a new Resend key, Hubtel added later): edit it, then Restart.

## Rollback

File Manager: Upload the previous release's zip (if it is no longer in `emma-api`) and Extract it into `emma-api`; or,
when its folder is still in `releases/`, edit `app.js` to name that folder. Then Restart.

Migrations are never undone. The older release starts on the newer schema (the log lists the migrations it does not
know); a release written by the zero-downtime rules works with it. If it does not, restore the backup taken before the
update (below) and accept losing what happened since.

## When setup fails

The 503 and the log say which step failed, the migration and the database's error (never a password), and what to do.
The app never drops or rewrites data to recover; you decide, with cPanel's screens:

- **The first install failed at `migrate`** (the database is new): empty the database (phpMyAdmin: select the
  database, **Check all**, With selected: **Drop**, with foreign key checks off; or delete it in MySQL Databases, create
  it again and add the user with ALL PRIVILEGES), fix the cause, then Restart.
- **An update failed at `migrate`**: the store answers 503 and runs nothing. In File Manager, **Download** the backup
  the update took, `backups/emma-<time>-before-<tag>.sql.gz`. In phpMyAdmin empty the database as above, then
  **Import** the downloaded file (cPanel → Backup → Restore a MySQL Database Backup does the same, but leaves tables
  the backup lacks: empty the database first). Then extract the previous release's zip (Rollback) and Restart. The
  backup holds the store as it was when the update started; the store answered 503 since, so nothing is lost.
- **`settings` after the database holds a store, naming secrets**: `.env` lost its secrets. Upload the copy you kept
  (File Manager → Upload into `emma-api`, replacing `.env`), set its permissions to 600, Restart. New secrets would
  leave the two-factor secrets and the payment keys unreadable, so the app never makes them for an existing store.

Both drills above (an update whose migration fails, then this recovery) are part of the release drill.

## Backups

- **Before every update's migrations** the app dumps the database into `backups/` (the newest 5 kept, readable by the
  account only, outside `public_html`), with `mysqldump` and the credentials of `DATABASE_URL` in a temporary option
  file, never on a command line, and checks the dump is complete. File Manager → Download takes one off the host.
- **Any time**: cPanel → Backup → Download a MySQL Database Backup.
- **cPanel's own backups** (Backup, Backup Wizard or JetBackup, where offered) cover the home folder and the
  databases; download one regularly.
- **`.env`**: keep your copy (§6) with the backups, apart from the database dumps, and download it again after you
  change it.

## Logs

- **Passenger's log** (the file set in §3): the app's JSON lines with `requestId`; the setup's lines have `context`
  `FirstStart`, with the step and the release. Some hosts also keep `stderr.log` in the application folder.
- **Sentry**: set `SENTRY_DSN` in `.env` (the startup file loads `.env` before error tracking starts).
- There are no metrics on shared hosting (ADR-0019); the failed-job emails to the Owner are the signal.

## What differs from a VPS

- **One process** under Passenger serves requests and runs the jobs; Passenger may start more under load, each with its
  own database pool (`connectionLimit`). Only one of them sets up at a time; the others wait and then check again.
- **Updates stop the store while their migrations run** (above).
- **Idle stops** pause the jobs (§4). When Passenger stops the process (idle, restart, update), it lets the jobs in
  flight finish before it exits; a job cut off anyway runs again once its 60-second lease has passed.
- **Guards** may be refused (§6). **Search** differs ([ADR-0018 §8](../roadmap/ADRs/0018-database-portability.md)).
- **Limits** of the account (memory, processes, I/O) apply: `UV_THREADPOOL_SIZE=4` keeps the threads low; a virtual
  memory limit may need `NODE_OPTIONS=--disable-wasm-trap-handler` (§6).
- **Imports** store each upload (up to 10 MB) in one statement: a `max_allowed_packet` below that refuses large files
  (the `database` step warns).

## Troubleshooting

| Symptom | What to do |
|---|---|
| Passenger's error page, no 503 | The release did not load: read Passenger's log. `Node ... runs this application, the release needs Node 24`: choose Node 24 in Setup Node.js App, Restart. |
| 503 `SETUP_FAILED` | Read `message` (what failed and what to do), `step`, `missing`, `migration`; the table in §6. |
| 503 `SETUP_IN_PROGRESS` for long at `lock` | Another process is setting up (the migrations); it answers at `migrate`. |
| `Out of memory: Cannot allocate Wasm memory` | Add `NODE_OPTIONS=--disable-wasm-trap-handler` in Setup Node.js App, then Restart. |
| `User ... has exceeded the 'max_user_connections' resource` | Lower `connectionLimit` in `DATABASE_URL`, or ask the host to cap Passenger's processes for the app. |
| The log warns that the host refuses triggers | Expected on many hosts (§6). |
| Setup Node.js App reports a problem with `node_modules` | Do not press Run NPM Install; the app never uses the selector's `node_modules`. |
| Emails and scheduled jobs run late | The process was stopped while idle: check the keep-alive cron job (§4). |
| Every visitor hits rate limits at once | The app sees one address for everyone: §7. |

## Appendix: with a shell (optional)

Nothing above needs a shell. Where the host offers Terminal or SSH, two tools help:

- `bash ~/emma-api/releases/emma-backend-<tag>-cpanel/check-host.sh` reads, and changes nothing: the operating
  system, glibc and OpenSSL, the Node.js versions offered, whether WebAssembly memory can be reserved, the cPanel
  resource limits and quotas, cron, outbound HTTPS, then (it asks for the database name, user and password; the
  password is not shown or printed) the server's version and settings, the user's connection limit and grants,
  whether the guard triggers can be installed, and whether TCP connections work (else it names the socket for
  `&socketPath=` in `DATABASE_URL`).
- A backup larger than phpMyAdmin's upload limit imports with `gunzip -c ~/emma-api/backups/<dump> | mysql -u <user> -p
  <database>` (it asks for the password) into the emptied database.

## The release drill

`bash scripts/release/cpanel-drill.sh [--db mysql84|mariadb1011|both] [--bundle <zip>] [--keep] [--cleanup]` (Git
Bash, with Docker) rehearses this runbook with no shell step on the host after the upload. Real: Apache and Phusion
Passenger 6.3.1 (Phusion's packages), Node 24 from nodejs.org, a fresh MySQL 8.4 or MariaDB 10.11 server, an
unprivileged account that runs the application, cron. Emulated, since cPanel and CloudLinux are licensed and install
over a whole host: AlmaLinux 8 stands in for CloudLinux 8; Setup Node.js App's work is the virtual host's Passenger
lines (what it writes in `.htaccess`) and the application folder with its sample `app.js` and `node_modules` link into
`~/nodevenv`; each screen is a `docker exec` as the account or the database's root: File Manager (Upload, Extract with
`unzip -o`, Edit), Restart (touching `tmp/restart.txt`), Cron Jobs (crontab), MySQL Databases (a database and a user
with rights on it only and a connection limit of 20) and phpMyAdmin (dropping the tables, importing a dump). Paystack
and Resend are the load test's stand-ins (`ops/loadtest/stubs/`): Paystack over TLS, reached as `api.paystack.co` on
the drill's network with a certificate from a throwaway CA, which the application trusts through `NODE_EXTRA_CA_CERTS`
set as Setup Node.js App sets an environment variable (a `SetEnv` line in `.htaccess`, so in Passenger's environment
when the process starts: `.env` is read too late for it); Resend over HTTP (`RESEND_BASE_URL`).

Per database: the first start (`.env` written, 503 naming the missing settings); `.env` filled in, Restart with two
Passenger processes (`PassengerMinInstances 2` in the server configuration, as a host may set it: `.htaccess` may not),
one applying the migrations while the other waits for the setup lock; a host refusing the guard triggers (MySQL: binary
logging; MariaDB: a user without `TRIGGER`), logged, setup completing; the five secrets made into `.env` (600) and the
Owner created from an `OWNER_PASSWORD` holding `#`; the `OWNER_PASSWORD` reminder; the keep-alive cron job; then,
through Apache and Passenger: health and a GraphQL query, the Owner's sign-in and the client address the app records
(and that a client's `X-Forwarded-For` is ignored), two-factor enrolment and a product whose low-stock event the process
relays and processes, a missed scheduled job running once, a store set up through the API (P12-C.3: the Owner's sign-in
with two-factor and step-up, the Paystack key checked against the stand-in, a delivery zone with its fee, a published
product in stock) and a new customer's order for delivery paid online (`POST /payment/initialize`, then Paystack's
`charge.success` webhook signed with the store's key) until it is CONFIRMED, its payment CAPTURED, and the customer's
emails SENT and received by the Resend stand-in; Passenger stopping the process with an email job in flight (the Resend
stand-in answering after 20 s); an update with a new migration (the backup before it checked), a release whose migration
fails (503 `SETUP_FAILED` naming it, no application or background work started), the recovery above (tables dropped, the
backup imported, the previous zip extracted), a rollback by extracting the first zip again, the paid order kept through
both; and the appendix's tools. It removes every container, network, image and bundle it made (`--keep` leaves them,
`--cleanup` removes them later). Report: `tmp/cpanel-drill/drill-<stamp>.txt`.

Not covered: a real CloudLinux host (LVE limits, CageFS, the Node.js Selector itself), cPanel's own screens, LiteSpeed,
and Cloudflare in front.
