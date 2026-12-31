# Runbook: one store on cPanel shared hosting

From a Windows machine with this repository to a store on a cPanel host: Passenger runs the API and the background
work as one Node.js process, MySQL or MariaDB holds the data, the background jobs and the short-lived state, and there
is no Redis ([ADR-0019](../roadmap/ADRs/0019-shared-hosting-runtime.md)). Tools: `npm run release -- cpanel` builds
one zip (`scripts/release/`); inside it `check-host.sh` checks the host once and `emma.sh` installs, updates and rolls
back releases on the host (`deploy/cpanel/`).

Related: [go-live](go-live.md) (setting up the store once it runs), [deploy on a VPS](deploy-vps.md) (for a store
that outgrows shared hosting), [zero-downtime migrations](zero-downtime-migrations.md), [backup and
restore](backup-and-restore.md) (PostgreSQL; MySQL relies on the dumps below and the host's backups).

## What runs on the host

| Part | Where | Notes |
|---|---|---|
| The application | Passenger (Setup Node.js App), Node 24 | One process holds the API, the outbox relay, the job runner and the schedules (`ROLE=all`). Passenger may start a second one under load. |
| Database | MySQL 8.0+ or MariaDB 10.6+ from cPanel → MySQL Databases | Also holds the background jobs (`BackgroundJob`, `JobSchedule`) and the short-lived state (`StateEntry`: sessions ended, codes, rate limits). |
| Keep-alive | A cPanel cron job every 5 minutes | Requests `/health/live`, so Passenger rarely stops the idle process; while it is stopped, due jobs wait. |
| Backups | `emma.sh backup` (mysqldump) and cPanel's own backups | Before every deploy, `emma.sh` dumps the database. |

Not on shared hosting: Redis, the metrics listener, CDN purges and the dev outbox (ADR-0019 rule 4). Search runs on
MySQL's full-text index, with the differences [ADR-0018 §8](../roadmap/ADRs/0018-database-portability.md) lists.

The application root (here `~/emma-api`; any directory outside `public_html`):

```
~/emma-api/
  .env              settings and secrets, mode 600 (emma.sh init writes it)
  app.js            Passenger's startup file, written by emma.sh: starts current/app.js
  current           a link to the release that runs: releases/emma-backend-<tag>-cpanel
  releases/         the current and previous unpacked releases (each with its own node_modules)
  release.state     their tags
  backups/          database dumps, mode 700
  tmp/              restart.txt (Passenger restarts the app when it changes), release-started
  emma.sh           the host script, copied from the current release
  node_modules      the Node.js Selector's link into ~/nodevenv; unused (left alone)
```

## Host requirements

- **cPanel with Setup Node.js App** (CloudLinux's Node.js Selector; cPanel's Application Manager works the same way)
  offering **Node 24** (CloudLinux `alt-nodejs24`, cPanel `ea-nodejs24`). The bundle is built and drilled for Node 24.
- **MySQL 8.0+ or MariaDB 10.6+.** Drilled on MySQL 8.4 and MariaDB 10.11.
- **SSH or cPanel's Terminal**, and **cron jobs**.
- **Resources:** one process takes about 320 MB of memory and 11 threads (drilled); a release unpacked takes about
  530 MB and 29,000 files and folders (inodes), and two are kept. A plan with 1 GB of memory for the account and
  100,000 inodes is comfortable for a small shop.
- **Outbound HTTPS** to Paystack, Resend, Cloudinary and Hubtel.
- Hosts running **LiteSpeed** instead of Apache start Node.js apps with LiteSpeed's own loader, not Passenger: not
  drilled, so check the client address there (step 10).

## 1. Build a release (Windows, repository root)

```powershell
npm run release -- cpanel                # AlmaLinux 8 build; refused while the working tree has uncommitted changes
npm run release -- cpanel --alma 9       # the same on AlmaLinux 9
npm run release -- cpanel --allow-dirty  # test builds only; the tag ends in -dirty
```

It builds inside an AlmaLinux container (CloudLinux's base) with Node 24 from nodejs.org, so bcrypt, sharp and
Prisma's schema engine are the Linux ones the host runs, and writes one file, `release\emma-backend-<tag>-cpanel.zip`
(tag: UTC `YYYYMMDD-HHMM-<commit>`), about 145 MB. Inside, in one directory: `app.js`, `dist/` (built for MySQL),
production `node_modules/` with the Prisma CLI and its schema engines for OpenSSL 1.1 and 3 (one zip serves
CloudLinux 8 and 9), `prisma/mysql/` (schema, migrations, `guards.sql`), `prisma.mysql.config.ts`, `emma.sh`,
`check-host.sh`, `env.template`, `package.json`, `RELEASE.json` and a `README.txt`. `npm run deploy -- cpanel` only
points here: a cPanel deploy is an upload.

## 2. Database and user

cPanel → **MySQL Databases**:

1. Create a database, e.g. `shop` (cPanel names it `<account>_shop`).
2. Create a user, e.g. `api`, with a password from the generator. Keep the password for `DATABASE_URL`.
3. Add the user to the database with **ALL PRIVILEGES**. They include `TRIGGER`, which the guard triggers need (§7).

## 3. Upload and unzip

1. cPanel → File Manager: create `emma-api/releases` in your home directory, open it, **Upload** the zip.
2. cPanel → Terminal (or SSH):

   ```bash
   cd ~/emma-api/releases && unzip -q emma-backend-<tag>-cpanel.zip && rm emma-backend-<tag>-cpanel.zip
   ```

   Without `unzip`, File Manager's **Extract** does the same.

## 4. Check the host

```bash
bash ~/emma-api/releases/emma-backend-<tag>-cpanel/check-host.sh
```

It reads, and changes nothing: the operating system, glibc and OpenSSL, the Node.js versions the host offers, whether
WebAssembly memory can be reserved under the account's limits, the cPanel resource limits and quotas, the tools
`emma.sh` needs, cron, outbound HTTPS, then (it asks for the database name, user and password; the password is not
shown or printed) the server's version and settings, the user's connection limit and grants, whether the guard
triggers can be installed, and whether TCP connections work. It ends with a summary; fix every FAIL first.

| Line | Meaning |
|---|---|
| FAIL no Node 24 | Ask the host for Node 24 (`alt-nodejs24` / `ea-nodejs24`), or choose another host. |
| WARN ... NODE_OPTIONS=--disable-wasm-trap-handler | The account's virtual memory limit refuses WebAssembly's address-space reservation, which Prisma needs: add that variable in step 5 (not to `.env`: Node reads it before the app starts). |
| WARN no TRIGGER privilege / will refuse the guard triggers | The database guards will not install (§7); the application still checks every rule. |
| WARN max_allowed_packet | Product imports above that size will be refused. |
| OK DATABASE_URL: ... connectionLimit=N | The connection string to use in step 6, with a pool size that fits the user's connection limit. |
| WARN TCP ... is refused | Add `&socketPath=<the path it names>` to `DATABASE_URL`. |

## 5. Create the Node.js application

cPanel → **Setup Node.js App** → **Create Application**:

| Field | Value |
|---|---|
| Node.js version | 24 (the newest 24.x offered) |
| Application mode | Production |
| Application root | `emma-api` |
| Application URL | the API's address, e.g. `api.myshop.com` (create that subdomain first, in cPanel → Domains) |
| Application startup file | `app.js` |
| Passenger log file | `/home/<account>/emma-api/passenger.log` (where the app's log lines go) |
| Environment variables | none, except `NODE_OPTIONS=--disable-wasm-trap-handler` when check-host.sh asked for it |

Create it. The selector adds a sample `app.js` and a `node_modules` link into its own environment: leave both (deploy
moves the sample aside; each release carries its own `node_modules`). Never press **Run NPM Install**: the bundle's
packages are already built.

## 6. Settings (.env)

```bash
bash ~/emma-api/releases/emma-backend-<tag>-cpanel/emma.sh init https://api.myshop.com
```

It writes `~/emma-api/.env` (mode 600) from `env.template`: the fixed cPanel values (`NODE_ENV=production`,
`ROLE=all`, `STATE_BACKEND=database`, `METRICS_ENABLED=false`, `UV_THREADPOOL_SIZE=4`, `TRUST_PROXY=loopback`), the
five secrets generated (`JWT_SECRET`, `JWT_REFRESH_SECRET`, `JWT_RESET_SECRET`, `MFA_ENCRYPTION_KEY`,
`PAYMENT_CONFIG_ENCRYPTION_KEY`) and `API_URL`, `JWT_TOKEN_ISSUER`, `JWT_TOKEN_AUDIENCE` set to the API URL, then
lists the values left to fill in. Edit the file with `nano ~/emma-api/.env`, or File Manager's editor (Settings →
Show Hidden Files):

| Variable | Value |
|---|---|
| `DATABASE_URL` | `mysql://<account>_api:<password>@localhost:3306/<account>_shop?connectionLimit=5`, with the pool size check-host.sh suggested; on MySQL 8 add `&allowPublicKeyRetrieval=true`. Percent-encode special characters in the password: `@` `%40`, `:` `%3A`, `/` `%2F`, `#` `%23`, `?` `%3F`, `%` `%25`. Each Passenger process opens up to `connectionLimit` connections. |
| `FRONTEND_URL`, `ALLOWED_ORIGINS` | the storefront's `https://` address |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | from resend.com, with the sender's domain verified there |
| `CLOUDINARY_*` | from the Cloudinary console |
| `GOOGLE_*`, `FACEBOOK_*` | the OAuth apps; the API requires all four, any non-placeholder values without that sign-in |
| `HUBTEL_*` (optional) | SMS: cash on delivery, guest checkout and delivery codes need it; remove the `#` of all three |
| `SENTRY_DSN` (optional) | error tracking |

To make a secret by hand instead: `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` (in
the environment Setup Node.js App shows, or with `/opt/alt/alt-nodejs24/root/usr/bin/node`), one per variable, all
different. **Copy `.env` off the host** into a password manager, apart from the backups: without its
`MFA_ENCRYPTION_KEY` and `PAYMENT_CONFIG_ENCRYPTION_KEY` no dump can be used as it was. Never change those two once the
store runs.

## 7. Deploy

```bash
bash ~/emma-api/releases/emma-backend-<tag>-cpanel/emma.sh deploy
```

In order, stopping at the first problem with nothing switched:

1. checks `.env` with this release's own startup validation plus what cPanel needs (production, `database` state,
   a MySQL URL, `API_URL`), naming each bad variable;
2. dumps the database if it already holds a release (`backups/emma-<time>-predeploy-<tag>.sql.gz`);
3. applies the migrations (`prisma migrate deploy`); if they fail, the running release keeps running and the dump to
   restore is named;
4. installs the database guard triggers of `prisma/mysql/guards.sql` (all or none). **A host may refuse them**: binary
   logging without `log_bin_trust_function_creators`, or no `TRIGGER` privilege. `emma.sh` then warns and carries on:
   the application checks every rule itself (row locks, conditional updates); only the database's second line of
   defence is missing ([ADR-0018 §6](../roadmap/ADRs/0018-database-portability.md)). Once the host allows them,
   `~/emma-api/emma.sh guards` installs them;
5. checks the database against the release's schema (drift); differences are printed, reported, and do not stop the
   deploy;
6. writes `app.js` and `emma.sh` into the application root, points `current` at the release and touches
   `tmp/restart.txt`; Passenger starts the new release on the next request;
7. waits up to 3 minutes for `API_URL/health/ready` to answer from the new release, then keeps the current and
   previous releases and deletes older ones.

## 8. The Owner

```bash
~/emma-api/emma.sh owner
```

Email, name and password (not shown). Then continue with [go-live](go-live.md) §2 step 2 (sign in, two-factor) and
the sections after it.

## 9. Keep-alive cron job

cPanel → **Cron Jobs** → Add New Cron Job: Common Settings **Once Per Five Minutes** (`*/5 * * * *`), command:

```bash
curl -fsS --max-time 60 https://api.myshop.com/health/live >/dev/null 2>&1
```

Passenger stops an application nobody has requested for a while (its idle time, set by the host) and starts it on the
next request. While it is stopped, emails, scheduled jobs and the outbox wait in the database; they run when it starts
again. Paystack's webhooks are requests, so they start it themselves. If the host allows only a longer interval, use
its shortest.

## 10. Check the client address

Every per-IP rate limit keys on the client address the app sees. Passenger hands each request on as if from
127.0.0.1 and adds the address the web server saw as the last `X-Forwarded-For` entry, which `TRUST_PROXY=loopback`
takes (drilled; a client's own `X-Forwarded-For` is ignored). Check it once: sign in as the Owner, then read the
newest `SIGN_IN` entry of `auditLog`: its `ip` must be your own public address. If it shows the host's address or
Cloudflare's (a proxy that is not on loopback), set `TRUST_PROXY=2` (Cloudflare in front of the host), run
`~/emma-api/emma.sh restart`, and check again.

## Updates

1. On Windows: `npm run release -- cpanel`.
2. Upload the zip to `~/emma-api/releases/` and unzip it there (§3).
3. `~/emma-api/emma.sh deploy releases/emma-backend-<new tag>-cpanel`

The same steps as §7, with a dump first. The previous release serves while the migrations run, so write them by the
[zero-downtime rules](zero-downtime-migrations.md). When a release needs a new variable, the `.env` check names it:
add it and deploy again.

**Changing `.env`** (a new Resend key, Hubtel added later): edit it, then `~/emma-api/emma.sh restart` (checks it,
restarts, waits for health).

## Rollback

```bash
~/emma-api/emma.sh rollback
```

Points `current` back at the previous release and restarts. Migrations are never undone: when the release being left
applied migrations the previous one lacks, `emma.sh` lists them and asks you to type `yes`. A release written by the
zero-downtime rules still works with the newer schema; otherwise restore its predeploy dump (below) and accept losing
what happened since. Running rollback again returns to the newer release.

## Backups

- **Before every deploy** `emma.sh` dumps the database (`backups/emma-<time>-predeploy-<tag>.sql.gz`), and
  `~/emma-api/emma.sh backup` takes one now (`-manual`). They use `mysqldump` with the credentials of `DATABASE_URL`
  (through a temporary option file, never the command line), are checked complete, and are readable by you only.
- **Nightly**: cPanel → Cron Jobs, at 02:00: `~/emma-api/emma.sh backup >/dev/null && find ~/emma-api/backups -name
  'emma-*.sql.gz' -mtime +30 -delete`. RPO: 24 hours.
- **cPanel's own backups** (Backup, Backup Wizard or JetBackup, where offered) cover the home directory and the
  databases; download one regularly.
- **Copy dumps off the host**, and keep `.env` apart from them.

**Restore** (not drilled): stop new writes (put the storefront in maintenance), then in cPanel → phpMyAdmin select
the database, **Check all**, **With selected: Drop** (foreign key checks off), then **Import** the `.sql.gz`. A dump
larger than phpMyAdmin's upload limit goes through the Terminal: `gunzip -c ~/emma-api/backups/<dump> | mysql -u
<user> -p <database>` (it asks for the password) into the emptied database. Then `~/emma-api/emma.sh deploy` re-applies
the migrations the dump predates, or roll back to the release the dump came from.

## Logs

- **Passenger's log** (the file set in §5): the app's JSON lines with `requestId`, and Passenger's own start and stop
  messages. Some hosts also keep `stderr.log` in the application root.
- **Sentry**: set `SENTRY_DSN` in `.env` (app.js loads `.env` before error tracking starts).
- `~/emma-api/emma.sh status`: the current and previous release, the release the running process started, health and
  the latest dump.
- There are no metrics on shared hosting (ADR-0019); the failed-job emails to the Owner are the signal.

## What differs from a VPS

- **One process** under Passenger serves requests and runs the jobs; Passenger may start more under load, each with its
  own database pool (`connectionLimit`).
- **Idle stops** pause the jobs (§9). When Passenger stops the process (idle, restart, update), it lets the jobs in
  flight finish before it exits; a job cut off anyway runs again once its 60-second lease has passed.
- **Guards** may be refused (§7). **Search** differs ([ADR-0018 §8](../roadmap/ADRs/0018-database-portability.md)).
- **Limits** of the account (memory, processes, I/O) apply: `UV_THREADPOOL_SIZE=4` keeps the threads low; a virtual
  memory limit may need `NODE_OPTIONS=--disable-wasm-trap-handler` (§4).
- **Imports** store each upload (up to 10 MB) in one statement: a `max_allowed_packet` below that refuses large files.

## Troubleshooting

| Symptom | What to do |
|---|---|
| `emma.sh: no Node.js 24 found` | Pick Node 24 in Setup Node.js App; or set `EMMA_NODE` to a Node 24 binary (e.g. `/opt/alt/alt-nodejs24/root/usr/bin/node`). |
| `.env: ...` lines | Each names a bad variable: fix `~/emma-api/.env`, run the command again. |
| `cannot reach the database` | `DATABASE_URL`: user and database with the account prefix, the password percent-encoded, `allowPublicKeyRetrieval=true` on MySQL 8, `socketPath` when TCP is refused (check-host.sh). |
| `the backup failed` | `mysqldump` missing (check-host.sh lists the tools) or the user's rights; take a cPanel backup, then fix it before deploying. |
| The deploy warns that the host refuses triggers | Expected on many hosts (§7). |
| `did not answer .../health/ready within 180 s` | Read Passenger's log. Common causes: the WebAssembly limit (§4), the account's memory limit, the database's connection limit (lower `connectionLimit`), a wrong `.env` value. `~/emma-api/emma.sh rollback` meanwhile. |
| `Out of memory: Cannot allocate Wasm memory` | Add `NODE_OPTIONS=--disable-wasm-trap-handler` in Setup Node.js App, then `~/emma-api/emma.sh restart`. |
| `User ... has exceeded the 'max_user_connections' resource` | Lower `connectionLimit` in `DATABASE_URL`, or ask the host to cap Passenger's processes for the app. |
| Setup Node.js App reports a problem with `node_modules` | Do not press Run NPM Install; the app never uses the selector's `node_modules`. |
| Emails and scheduled jobs run late | The process was stopped while idle: check the keep-alive cron job (§9). |
| Every visitor hits rate limits at once | The app sees one address for everyone: §10. |

## The release drill

`bash scripts/release/cpanel-drill.sh [--db mysql84|mariadb1011|both] [--bundle <zip>] [--keep] [--cleanup]` (Git
Bash, with Docker) rehearses this runbook: it builds a bundle (`npm run release -- cpanel --allow-dirty`), then, per
database, starts a stand-in host (AlmaLinux 8 with Apache and Phusion Passenger 6.3.1 from Phusion's packages, Node 24
where CloudLinux puts it, a Node.js Selector-style application root with its sample `app.js` and `node_modules` link,
an unprivileged account; no Docker, no Redis) next to a fresh MySQL 8.4 or MariaDB 10.11 server whose user has ALL
PRIVILEGES on one database and a connection limit of 20. As that account it uploads and unzips the bundle, runs
`check-host.sh`, `emma.sh init` and `deploy` and creates the Owner; then, through Apache and Passenger, it checks
health and a GraphQL query, the native modules, the Owner's sign-in and the client address the app records (and that a
client's `X-Forwarded-For` is ignored), two-factor enrolment and a product whose low-stock event the same process
relays and processes, a missed scheduled job running once, `emma.sh restart`, Passenger stopping the process with an
email job in flight (a Resend stand-in answering after 12 s), an update to a second bundle (with its predeploy dump), a
rollback and a backup. It removes every container, network, image and bundle it made (`--keep` leaves them,
`--cleanup` removes them later). Report: `tmp/cpanel-drill/drill-<stamp>.txt`.

Not covered: a real CloudLinux host (LVE limits, CageFS, the Node.js Selector itself), LiteSpeed, cPanel's UI, the
restore, and Cloudflare in front (P12-C.3 deploys on a real host).
