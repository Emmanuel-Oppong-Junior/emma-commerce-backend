# ADR-0019 — Running on cPanel shared hosting, without Redis

Status: **Accepted with a change** (Emmanuel, 2026-12-24: "Accept, start wave 2", then "cpanel does not provide redis, should not be required for cpanel deployment"). Rule 4 below follows from his change; its database design is the proposed default, open to confirmation. · Date: 2026-12-24 · Decision owner: Emmanuel · Amends ADR-0009 (worker process, BullMQ) and ADR-0011 (Redis required) for shared hosting only · Depends on ADR-0018 (MySQL)

## Context
cPanel runs a Node.js application through Phusion Passenger ("Setup Node.js App" / Application Manager):
- one application per domain;
- processes start on the first request and stop after an idle period; under load Passenger may run several;
- no supervisor for a second long-running process;
- no root, no Docker and **no Redis**;
- cron jobs at the host's interval, and SSH or the cPanel Terminal on most plans.

This backend expects more:
- **A separate worker** (ADR-0009): outbox relay, BullMQ processors, schedulers.
- **Redis** (ADR-0011): 4 BullMQ queues, plus 19 other Redis users:
  - security state: session revocations, step-up verifications, SMS codes, delivery codes, sign-in attempts and lockouts, velocity counters, guest-link counters;
  - rate limits;
  - caches;
  - funnel counters;
  - CDN purges;
  - the dev outbox.
- **A metrics listener** on its own port.
- **Node 24.**
- **Native modules and binaries** that must match the host's Linux (CloudLinux 8 or 9, RHEL compatible).

## Decision
1. **`ROLE=all`** (new): one Node process starts the API and the worker (outbox relay, job runner, schedules). The worker part opens no listener of its own; the API's `/health/live` and `/health/ready` cover the process. Used only on shared hosting; elsewhere the processes stay separate (ADR-0009).
2. **Passenger entry.** `app.js` at the bundle root starts `dist/main.js` with `ROLE=all` and `METRICS_ENABLED=false`. A shared host cannot expose a metrics port, and Passenger takes over the process's first listener.
3. **Keep-alive.** A cPanel cron job requests `/health/live` every 5 minutes (or the host's shortest interval), so Passenger rarely stops the process.
   - While it is stopped, due jobs wait in the database and run when it starts again.
   - Paystack webhooks are requests, so they start it themselves.
4. **No Redis: `STATE_BACKEND=database`.** It is explicit, never a silent fallback, so ADR-0011 holds wherever it is unset (default `redis`, the VPS). With it:
   - **Jobs.** A database job queue replaces BullMQ behind one `JobQueue` port: enqueue with an id that makes re-enqueueing a no-op, optional delay, attempts with exponential backoff, the same processors.
     - Tables `BackgroundJob` (queue, name, data, status, attempts, run-at, lease) and `JobSchedule` (repeatable jobs and their next run).
     - The runner claims due jobs with `FOR UPDATE SKIP LOCKED` (PostgreSQL, MySQL 8, MariaDB 10.6) and a lease. So several Passenger processes never run one job twice, and a job whose process died is claimed again when its lease runs out (processors are already idempotent per job id).
     - Schedules keep the cron patterns of `maintenance-jobs.ts`, read by a small pure cron matcher, so there is no new dependency.
     - Failed jobs stay 30 days. `failedJobs`, `retryFailedJob`, `dismissFailedJob` and the failed-job staff alerts work on them. The outbox relay writes jobs instead of BullMQ messages.
   - **Security state in the database**, shared by every process and kept across restarts: session revocations and generations, step-up verifications, SMS codes and their limits, delivery codes, sign-in attempts, gates and known networks, lockout notices, guest-link counters, velocity counters.
     - Same rules and lifetimes as today. Rows carry an expiry time and are purged by a maintenance job. Each atomic Redis script becomes one transaction with a row lock or a conditional update.
   - **Rate limits** are counted in the database too: one upsert per limited request, so limits hold across Passenger processes.
   - **Caches in process memory:** the response cache, persisted queries and the store-feature switches. Losing them is harmless; each process warms its own.
   - **Funnel counters** are database counters.
   - **Not available without Redis:** CDN purges (shared hosting has no CDN) and the dev outbox (development only).
5. **Release bundle.** `npm run release -- cpanel` builds inside a RHEL-compatible container (AlmaLinux 8 by default, 9 by flag) with Node 24, so native modules and Prisma's schema engine match the host. One zip, `release/emma-backend-<tag>-cpanel.zip`, contains:
   - `dist/`;
   - production `node_modules` with the MySQL Prisma client and the Prisma CLI;
   - `prisma/mysql/` (schema and migrations) and the MySQL guard SQL (ADR-0018 rule 6);
   - `app.js`, an `.env` template (`STATE_BACKEND=database`, `ROLE=all`) and a README.
6. **Migrations and guards** run from the application directory over SSH or the cPanel Terminal, or from a machine the host's Remote MySQL allows.
7. **Host check first.** `deploy/cpanel/check-host.sh` is run once over SSH. It reports:
   - the Node versions offered;
   - the MySQL or MariaDB version;
   - whether the database user may create a trigger (which decides the guards);
   - memory and process limits, and the cron interval.

## Consequences
- **Two job and state backends to keep in step.** The e2e suite runs with Redis on PostgreSQL (the VPS configuration) and with `STATE_BACKEND=database` on MySQL and MariaDB (the cPanel configuration). The database backend is also exercised on PostgreSQL by its own tests.
- **More database work per request on shared hosting:** a rate-limit upsert, and a session-revocation lookup next to the membership read. Fine at small-shop traffic; a store that outgrows it moves to the VPS target, with a MySQL-to-PostgreSQL export as a separate task when first needed.
- **Background work pauses** when the process idles out (bounded by the keep-alive interval) and shares one process with requests.
- **No metrics on shared hosting.** Logs go to Passenger's log; Sentry works as anywhere.

## Reversibility
Moderate. The database backend is additive behind ports. Removing it later deletes code and two tables; the Redis path is untouched.
