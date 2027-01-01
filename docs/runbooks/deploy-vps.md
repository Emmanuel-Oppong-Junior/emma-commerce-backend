# Runbook: one store on a Linux server (VPS)

From a Windows machine with this repository to a store running on one Linux server: HTTPS, Postgres, Redis, the API,
the worker and nightly database dumps, with one command to build a release and one to ship it. Tools:
`npm run release` and `npm run deploy` (`scripts/release/`), and `emma.sh` on the server (`deploy/vps/`).

Related: [go-live](go-live.md) (setting up the store once it runs), [backup and restore](backup-and-restore.md)
(restore methods and how to verify a restored database), [zero-downtime migrations](zero-downtime-migrations.md),
[Redis loss](redis-loss.md).

## What runs on the server

| Service | Image | Notes |
|---|---|---|
| `postgres` | `postgres:16` (Debian: alpine's musl sorts text by bytes, UAT-136) | Volume `postgres-data`. No host port. |
| `redis` | `redis:7-alpine` | Append-only file, `noeviction`, password. Volume `redis-data`. No host port. |
| `migrate` | the release image | `npx prisma migrate deploy`, run by `emma.sh` before a release starts. |
| `api` | the release image, `ROLE=api` | Reached only through Caddy. `/metrics` on 9464 inside the Docker network only. |
| `worker` | the release image, `ROLE=worker` | Outbox relay, queues, scheduled jobs. |
| `caddy` | `caddy:2-alpine` | Publishes 80 and 443 (also 443/udp for HTTP/3). Let's Encrypt certificate for `API_DOMAIN`, renewed by itself. |
| `backup` | `postgres:16-alpine` | `crond`: `pg_dump` at 02:00 UTC into `backups/`, then deletes dumps older than 30 days. |

Every long-running service restarts unless stopped and keeps at most 5 log files of 10 MB. The store directory
(default `~/emma`, one store per directory):

```
~/emma/
  .env            settings and secrets, mode 600, written once by emma.sh init
  compose.yaml    from the current release, like Caddyfile and emma.sh
  release.state   the current and previous release tags
  backups/        database dumps, mode 700
  releases/       the current and previous unpacked bundles
```

## Server prerequisites (once per server)

1. **Ubuntu 22.04 or 24.04.** Suggested size: 2 vCPU, 4 GB RAM, 40 GB disk or more (the app image is about 1.2 GB
   once loaded, mostly shared between releases; each kept bundle about 220 MB; dumps grow with the data).
2. **Docker Engine and the Compose plugin from Docker's own apt repository**:
   <https://docs.docker.com/engine/install/ubuntu/>. Ubuntu's `docker.io` packages are too old: `emma.sh` needs
   Compose 2.23.1 or later and refuses to run with less.
3. **A deploy user in the `docker` group**, made once by whoever has root:
   `sudo adduser --disabled-password deploy && sudo usermod -aG docker deploy`. The `docker` group is as powerful as
   root on that server, so the account is for deploying only. No sudo is needed after this.
4. **SSH key sign-in for it.** On Windows, once: `ssh-keygen -t ed25519` (PowerShell). Add the content of
   `%USERPROFILE%\.ssh\id_ed25519.pub` as a line of `/home/deploy/.ssh/authorized_keys` on the server (the provider's
   console, or a root session). Check with `ssh deploy@<server>`. Different keys per server go in
   `%USERPROFILE%\.ssh\config` (`Host`, `HostName`, `User`, `IdentityFile`); `npm run deploy` then takes the `Host`
   name.
5. **Firewall**: allow 22/tcp, 80/tcp, 443/tcp and 443/udp, nothing else. With ufw:
   `sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443 && sudo ufw enable`. Docker opens the ports
   it publishes past ufw; only Caddy publishes any here.
6. **DNS**: an A record (and AAAA if the server has IPv6) for the API host name, for example `api.myshop.com`,
   pointing at the server **before the first deploy**. Caddy asks Let's Encrypt for the certificate when it starts,
   through ports 80 and 443.

## Build a release (Windows, repository root)

```powershell
npm run release -- vps                          # linux/amd64; refused while the working tree has uncommitted changes
npm run release -- vps --platform linux/arm64   # for an ARM server (built through emulation: slower)
npm run release -- vps --allow-dirty            # test builds only; the tag ends in -dirty
```

It builds the image from the `Dockerfile` and writes one file, `release\emma-backend-<tag>-vps.tar` (tag: UTC
`YYYYMMDD-HHMM-<commit>`), then prints its path and size (about 220 MB). Inside: the image (`docker save`, gzipped),
`compose.yaml`, `Caddyfile`, `emma.sh`, `env.template`, `RELEASE.json` (tag, commit, UTC date, image id, platform) and a
`README.txt`.

## First deploy

```powershell
npm run deploy -- vps deploy@<server>    # options: --dir ~/emma  --bundle <path>  --port <n>  --ssh-config <file>
```

It takes the newest bundle in `release\`, uploads it with `scp` to `<dir>/releases/`, unpacks it there and runs its
`emma.sh deploy` through `ssh -t`. Run it from PowerShell or Windows Terminal: the first deploy asks questions, and
secrets are not shown as you type them.

| Question | Answer |
|---|---|
| API host name | The DNS name from the prerequisites, e.g. `api.myshop.com` |
| Storefront URL | The storefront's `https://` address (links in emails and SMS) |
| Allowed origins | The storefront origin(s), comma-separated; default the storefront URL |
| Resend API key, sender email | From resend.com; the sender's domain must be verified there |
| Cloudinary cloud name, API key, API secret | From the Cloudinary console |
| Google client id and secret, Facebook app id and secret | The OAuth apps. The API requires all four; a store without that sign-in can enter any values that are not placeholders |
| Hubtel (optional) | Client id, secret and sender id. Without SMS there is no cash on delivery, guest checkout or delivery codes |
| Sentry DSN (optional) | Error tracking |

`emma.sh` generates the three JWT secrets, `MFA_ENCRYPTION_KEY`, `PAYMENT_CONFIG_ENCRYPTION_KEY` and the Postgres and
Redis passwords (random hex), and sets `TRUST_PROXY=1`, `JWT_TOKEN_ISSUER` and `JWT_TOKEN_AUDIENCE`
(`https://<API host>`). To answer from a file instead: copy `env.template` from the bundle, fill it in, put it on the
server and run `bash ~/emma/releases/<bundle>/emma.sh init --answers <file>` before `npm run deploy`; delete the file
afterwards.

Then the deploy, in order:

1. loads the image and checks `.env` with that release's own startup validation (the same rules the API applies), so
   a missing or placeholder value stops it before anything running changes;
2. starts Postgres and Redis;
3. dumps the database if it already holds a release (`backups/emma-<time>-predeploy-<tag>.dump`);
4. applies the migrations; if they fail, nothing else changes, the running release keeps running, and the restore
   command for that dump is printed;
5. installs `compose.yaml`, `Caddyfile` and `emma.sh`, records the release, starts API, worker, Caddy and the backup
   job, and waits up to 5 minutes for the API and worker to report ready (`/health/ready`: database and Redis);
6. keeps the current and previous releases (bundles and images) and removes older ones.

After the first deploy:

1. **Copy `.env` off the server**, into a password manager or other secret store, kept apart from the backups. Without
   its `MFA_ENCRYPTION_KEY` and `PAYMENT_CONFIG_ENCRYPTION_KEY` no dump can be used as it was (two-factor and the
   stored Paystack key become unreadable).
2. Check `https://<API host>/health/ready` answers `"status":"ok"`.
3. Create the Owner: `ssh deploy@<server>`, then `~/emma/emma.sh owner` (email, name, password; the password is not
   shown). Continue with [go-live](go-live.md) §2 step 2 (sign in, two-factor) and the sections after it.

## Updates

```powershell
npm run release -- vps
npm run deploy -- vps deploy@<server>
```

The whole image (about 220 MB) is uploaded each time. The deploy runs the steps above (no questions now `.env` exists): `.env`
check, dump, migrations, then the API and worker restart on the new tag; expect a few seconds of 502 from Caddy while
they do. The old release serves while the migrations run, so write them by the
[zero-downtime rules](zero-downtime-migrations.md). When a release needs a new environment variable, the `.env` check
names it: add it to `~/emma/.env` and deploy again.

**Changing `.env`** (a new Resend key, Hubtel added later): edit `~/emma/.env`, then `~/emma/emma.sh deploy` with no
argument deploys the current release again with the new values (the previous tag stays the rollback target). Never
change `MFA_ENCRYPTION_KEY` or `PAYMENT_CONFIG_ENCRYPTION_KEY` (data is encrypted with them) nor `POSTGRES_PASSWORD`
(Postgres keeps the one it was created with).

**Moving the database off the alpine image** (once, for a store first deployed before UAT-136's fix, 2027-01): releases
from then on run `postgres:16` (Debian) instead of `postgres:16-alpine`, whose text order is byte order. A database
the alpine image made keeps indexes in that order, so the deploy refuses it (`the database was made by the postgres
alpine image`) before changing anything. Move it by dump and restore, on the server (about as long as a restore):
1. `~/emma/emma.sh backup` and note the dump it prints.
2. `cd ~/emma && docker compose down`, then `docker volume rm emma_postgres-data` (the volume is named after the store
   directory: `docker volume ls` shows it).
3. From Windows, `npm run deploy -- vps deploy@<server>` as usual: the release starts on an empty database.
4. `~/emma/emma.sh restore <the dump from step 1>`, then check the store as [Restore](#restore) says.

Never roll back to a release from before the move: it would start the alpine image on this database.

## Rollback

`~/emma/emma.sh rollback` goes back to the previous release: its image and its `compose.yaml` and `Caddyfile`, then
restarts the API and worker and waits for them. Running it again returns to the newer release.

Migrations are never undone. When the release being left applied migrations the previous one does not have, `emma.sh`
lists them and asks you to type `yes`. A release written by the zero-downtime rules still works with the newer schema;
otherwise, after rolling back, restore the dump taken before that deploy (`backups/*-predeploy-<tag>.dump`) and
accept losing what happened since.

## Backups

- **Nightly** at 02:00 UTC, `backups/emma-<time>-nightly.dump`, plus one before every deploy (`predeploy-<tag>`) and
  one per `~/emma/emma.sh backup`. Custom format (`pg_dump -Fc`), checked readable with `pg_restore --list` before it
  is kept, owned by the deploy user. Dumps older than 30 days are deleted. **RPO: 24 hours** (the last nightly dump);
  less right after a deploy or a manual dump.
- **They sit on the same server: copy them off.** For example a daily task on another machine:
  `scp deploy@<server>:emma/backups/emma-*-nightly.dump <backup folder>`. The provider's server snapshots are a
  useful extra, not a replacement.
- **Keep `.env` apart from the dumps** (see the first deploy): a restore needs the same `MFA_ENCRYPTION_KEY` and
  `PAYMENT_CONFIG_ENCRYPTION_KEY`.
- Not in a dump: Redis (rebuilt, see [Redis loss](redis-loss.md)), files in Cloudinary, Paystack's own records
  ([backup and restore](backup-and-restore.md) → what a backup does not cover).

## Restore

```bash
~/emma/emma.sh restore backups/emma-20270101T020000Z-nightly.dump   # any dump file on the server
```

Type the database name (`emma`) to confirm. It stops the API, worker and backup job, renames the live database to
`emma_before_restore_<time>`, creates an empty `emma`, restores into it (`pg_restore --no-owner --no-privileges
--exit-on-error`), analyzes, starts everything, waits until healthy and prints the time taken. If `pg_restore` fails,
the previous database is put back. Renaming rather than `pg_restore --clean` keeps the old database for comparison
and guarantees the result is exactly the dump: `--clean` drops only what the dump contains, so a table added by a
later migration would survive and break the next migration.

Afterwards:

- If the dump predates the current release's migrations, `emma.sh` warns: deploy again (`~/emma/emma.sh deploy`) to
  apply them, or roll back to the release the dump came from.
- Verify it as in [backup and restore](backup-and-restore.md) → verifying a restore (`scripts/dr/verify.sql` from the
  repository: `docker compose exec -T postgres psql -U emma -d emma -X -f - < verify.sql`, run in `~/emma`).
- Once satisfied, drop the kept copy: `cd ~/emma && docker compose exec postgres dropdb -U emma emma_before_restore_<time>`.

**On a new server**: do the prerequisites, put the old `.env` in `~/emma/` (`chmod 600`; set `BACKUP_OWNER` to the
new deploy user's `id -u`:`id -g` if it differs), deploy the same release with `npm run deploy` (no questions: `.env`
exists), copy the dump to the server and restore it, then move the DNS record.

## Day to day

- `~/emma/emma.sh status`: current and previous release, each container's state and health, the latest dump.
- `~/emma/emma.sh logs api -f` (also `worker`, `caddy`, `postgres`, `backup`): JSON log lines with `requestId`.
- `cd ~/emma && docker compose exec postgres psql -U emma emma`: a SQL session (`docker compose ps`, `logs` and
  `exec` work in `~/emma` without `emma.sh`).
- Metrics are served inside the Docker network only (`api:9464`, `worker:9464`); a Prometheus would join that
  network ([environments](../roadmap/environments.md) → Observability). Without one, the failed-job emails are the
  signal.

## Behind Cloudflare

With Caddy as the only proxy, `TRUST_PROXY=1`: the client address is one hop back. With Cloudflare's proxy in front,
set in `.env` `TRUST_PROXY=2` and `CADDY_TRUSTED_PROXIES='<Cloudflare's ranges from https://www.cloudflare.com/ips/,
space-separated>'`, use SSL mode "Full (strict)", then `~/emma/emma.sh deploy`. Without the trusted ranges Caddy
replaces the forwarded address with Cloudflare's, and every customer would share one rate limit.

## Troubleshooting

| Symptom | What to do |
|---|---|
| The deploy stops at "Checking .env" | The message names each bad variable (missing, placeholder, wrong format). Fix `~/emma/.env`, deploy again. |
| The browser warns about the certificate, or Caddy logs ACME errors | DNS must point at this server and 80/443 be open (`~/emma/emma.sh logs caddy`). After repeated failures Let's Encrypt rate-limits for a while. |
| "did not start cleanly" after a deploy | `~/emma/emma.sh status`, then `logs <service>`. `~/emma/emma.sh rollback` meanwhile. |
| "the migrations failed" | The old release still runs. Read the migration error; fix it in a new release (never edit an applied migration; [zero-downtime migrations](zero-downtime-migrations.md) → rolling deploy step 2). The printed restore command undoes a half-applied one. |
| "cannot reach Docker" | The deploy user is not in the `docker` group yet, or has not logged in again since. |
| "Docker Compose ... is too old" | Install Docker from Docker's apt repository (prerequisites). |
| "built for linux/arm64 but this server is linux/amd64" (or the reverse) | `npm run release -- vps --platform <the server's>`. |
| "another emma.sh command is running" | One command at a time per store; the lock goes with the process. |
| The disk fills up | `df -h`, `docker system df`. Old dumps in `backups/` (copied off first); `docker image prune` removes unused images (`emma.sh` keeps two releases). |
| "Pseudo-terminal will not be allocated" and the questions do not show | Run `npm run deploy` from PowerShell or Windows Terminal, or answer with `init --answers` first. |

## The release drill

`bash scripts/release/drill.sh` (Git Bash or Linux, with Docker) rehearses all of this on one machine: it builds a
bundle (`npm run release -- vps --allow-dirty`), starts a throwaway "VPS" (an Ubuntu 24.04 container with sshd and the
Docker CLI, driving the local Docker through its socket), runs `emma.sh init --answers` with dummy values
(`API_DOMAIN=localhost`, so Caddy uses its internal CA), deploys with the real `npm run deploy` over scp and ssh,
checks `/health/ready` and a public GraphQL query through Caddy (`curl -k`), plain HTTP redirecting and that only Caddy
publishes ports, creates the Owner, backs up, restores (timed; checks the dump's data is back and a table created after
it is gone), deploys a second tag (the same image re-tagged), rolls back, and removes every container, volume, image
and bundle it made (`--keep` leaves them, `--cleanup` removes them later). `--bundle <path>` skips the build. Report:
`tmp/release-drill/drill-<stamp>.txt`.

It needs about 3 GB of free memory for Docker. On Windows, a job that exhausts the host's RAM meanwhile (for example
`npm test` with Jest's default of one worker per CPU, each committing over 2 GB on this repository) makes Windows page out
Docker Desktop's VM: every container stalls while looking busy, and the drill fails on a health timeout. Run it when
nothing else heavy is running.
