#!/usr/bin/env bash
# cPanel release drill (P12-C.2, C.4): a cPanel bundle on a stand-in shared host, used only the way cPanel's screens
# use it: after the upload, no shell step on the host.
#
# Real: Apache and Phusion Passenger 6.3.1 (Phusion's packages; cPanel runs Node.js apps through Passenger too), Node 24
# from nodejs.org, a fresh MySQL 8.4 or MariaDB 10.11 server, an unprivileged account that runs the application, cron.
# Emulated, since cPanel and CloudLinux are licensed and install over a whole host: AlmaLinux 8 for CloudLinux 8; what
# Setup Node.js App sets up (the virtual host configured as its .htaccess lines do, the application root with its
# sample app.js and its node_modules link into ~/nodevenv); each screen action, done by docker exec as the account or
# the database's root: File Manager (Upload, Extract, Edit), Setup Node.js App's Restart (tmp/restart.txt), Cron Jobs
# (crontab), MySQL Databases (a database and a user with rights on it only) and the restore of a backup (phpMyAdmin or
# the Backup page). No Docker and no Redis on the host.
#
# Per database: the first start writes .env and answers 503 SETUP_FAILED naming the missing settings; filled in and
# restarted with two Passenger processes, one migrates while the other waits for it; the host refuses the guard
# triggers (MySQL: binary logging; MariaDB: a user without TRIGGER) and setup completes; the app makes its secrets into
# .env and creates the first Owner; then, through Apache and Passenger: health, GraphQL, the Owner's sign-in and the
# client address the app sees, an event relayed and processed, a due scheduled job, the keep-alive cron job, Passenger
# stopping the process with a job in flight, an update with a new migration (a backup first), a release whose migration
# fails (503 SETUP_FAILED, no background work) and the runbook's recovery, a rollback by extracting the first zip
# again; last, the optional shell tools of the runbook's appendix. In between (P12-C.3) the Owner sets a store up
# through the API (Paystack key, a delivery zone and fee, a product in stock) and a new customer orders and pays
# online: Paystack and Resend are the load test's stand-ins (ops/loadtest/stubs/; Paystack over TLS as api.paystack.co,
# its throwaway CA trusted through NODE_EXTRA_CA_CERTS in the application's environment, as Setup Node.js App sets it),
# the webhook is signed with the store's key, the customer's emails must reach the stand-in and their Notification
# rows be SENT, and the paid order must outlive the update, the recovery and the rollback. Prints a timed report and
# exits non-zero on any failure. Needs bash, Docker, node/npm and curl. Runbook: docs/runbooks/deploy-cpanel.md.
#
# Usage, from the repo root or a worktree:
#   bash scripts/release/cpanel-drill.sh [--db mysql84|mariadb1011|both] [--bundle <zip>] [--keep] [--uat] [--cleanup]
#   --db <name>      the database server(s) to drill against (default both, one after the other)
#   --bundle <zip>   drill this bundle instead of building one (npm run release -- cpanel --allow-dirty)
#   --keep           leave the last pass's containers, network and images in place (remove them with --cleanup)
#   --uat            per database, stop once the store is live and keep it for user acceptance testing (P12-U.1), both
#                    side by side: Apache on 127.0.0.1:18081 (MySQL 8.4) and :18082 (MariaDB 10.11), the demo store
#                    seeded (the first start's Owner replaced by the demo staff), Paystack, Resend, Hubtel and
#                    Cloudinary answered by the stand-ins (messages readable on :18091 and :18092); sign-in details in
#                    tmp/uat/cpanel-<db>/demo-accounts.md. Implies --keep; no update, failure or rollback steps
#   --cleanup        only remove what an earlier --keep run left behind
set -euo pipefail

dbs=(mysql84 mariadb1011)
bundle=""
keep=false
uat=false
cleanup_only=false
while (($#)); do
  case "$1" in
    --db)
      case "${2:-}" in
        mysql84 | mariadb1011) dbs=("$2") ;;
        both) dbs=(mysql84 mariadb1011) ;;
        *)
          echo "--db must be mysql84, mariadb1011 or both" >&2
          exit 1
          ;;
      esac
      shift 2
      ;;
    --bundle)
      bundle="${2:?--bundle needs a path}"
      shift 2
      ;;
    --keep)
      keep=true
      shift
      ;;
    --uat)
      uat=true
      keep=true
      shift
      ;;
    --cleanup)
      cleanup_only=true
      shift
      ;;
    *)
      echo "Unknown option '$1'. Usage: cpanel-drill.sh [--db mysql84|mariadb1011|both] [--bundle <zip>] [--keep] [--uat] [--cleanup]" >&2
      exit 1
      ;;
  esac
done

cd "$(git rev-parse --show-toplevel)"
export MSYS_NO_PATHCONV=1 # Git Bash would rewrite the container paths below into Windows paths

out=tmp/cpanel-drill
network=emma-cpanel-drill
host=emma-cpanel-drill-host
db=emma-cpanel-drill-db
stubs=emma-cpanel-drill-stubs
image_prefix=emma-cpanel-drill-host
stubs_image=emma-cpanel-drill-stubs
# Pinned like the bundle's own base and Node (scripts/release/cpanel-bundle.ts); Passenger from Phusion's signed yum
# repository, the version CloudLinux 9 ships at most a step behind.
alma_image=almalinux:8.10-20261114
passenger_version=6.3.1
node=/opt/alt/alt-nodejs24/root/usr/bin/node
app_root=/home/emma/emma-api
htaccess=/home/emma/public_html/.htaccess
stub_ca=/home/emma/paystack-stub-ca.crt
passenger_log=/var/log/passenger.log
database=emma_p12c2_drill
db_user=emma_p12c2
update_migration=20991231000000_drill_update
broken_migration=20991231000001_drill_broken
stamp=$(date -u +%Y%m%dT%H%M%SZ)
report="$out/drill-$stamp.txt"
full_log="$out/drill-$stamp.log"

warn() { echo "warning: $*" >&2; }

remove_drill_resources() {
  local name
  for name in "$host" "$db" "$stubs" emma-uat-cpanel-{mysql84,mariadb1011}-{host,db,stubs}; do
    if docker container inspect "$name" >/dev/null 2>&1; then docker rm -f "$name" >/dev/null || warn "could not remove $name"; fi
  done
  for name in "$network" emma-uat-cpanel-mysql84 emma-uat-cpanel-mariadb1011; do
    if docker network inspect "$name" >/dev/null 2>&1; then docker network rm "$name" >/dev/null || warn "could not remove $name"; fi
  done
  for name in mysql mariadb; do
    if docker image inspect "$image_prefix:$name" >/dev/null 2>&1; then
      docker image rm "$image_prefix:$name" >/dev/null || warn "could not remove $image_prefix:$name"
    fi
  done
  if docker image inspect "$stubs_image" >/dev/null 2>&1; then
    docker image rm "$stubs_image" >/dev/null || warn "could not remove $stubs_image"
  fi
  if [[ -f "$out/built-bundle" ]]; then rm -f -- "$(cat "$out/built-bundle")"; fi
  rm -rf -- "$out/secrets" "$out/built-bundle"
}

remove_pass_containers() {
  local name
  for name in "$host" "$db" "$stubs"; do
    if docker container inspect "$name" >/dev/null 2>&1; then docker rm -f "$name" >/dev/null || warn "could not remove $name"; fi
  done
}

if $cleanup_only; then
  remove_drill_resources
  echo "Removed the drill's containers, network, images and bundles."
  exit 0
fi

current_step=""
# A step that fails runs this trap inside its own redirection into the log, so it writes to the saved terminal (3, 4).
on_exit() {
  local status=$?
  exec 1>&3 2>&4
  if ((status != 0)); then
    echo "FAIL ${current_step:-the drill stopped} (exit code $status)" | tee -a "$report" >&2
    echo "Last lines of $full_log:" >&2
    tail -30 "$full_log" >&2 || true
  fi
  if $uat; then
    echo "Kept: the UAT environments (docker ps --filter name=emma-uat-cpanel; remove: --cleanup)"
  elif $keep; then
    echo "Kept: $host (docker exec -it -u emma $host bash), $db, $stubs, network $network (remove: --cleanup)"
  else
    remove_drill_resources
  fi
  exit $status
}

exec 3>&1 4>&2
mkdir -p "$out"
remove_pass_containers
if docker network inspect "$network" >/dev/null 2>&1; then docker network rm "$network" >/dev/null; fi
trap on_exit EXIT
: >"$report"
: >"$full_log"
log() { echo "$*" | tee -a "$report"; }
fail() {
  current_step=$*
  exit 1
}
now() { date +%s%N; }
# Not `"$@" || fail`: bash ignores set -e inside a function run as part of a || list, so a failing line in the step
# would go unnoticed. A failure exits through on_exit, which names current_step.
timed() {
  local name="$1" started seconds
  shift
  started=$(now)
  current_step=$name
  echo "--- $(date -u +%H:%M:%S) $name" >>"$full_log"
  "$@" >>"$full_log" 2>&1
  current_step=""
  seconds=$(awk -v a="$started" -v b="$(now)" 'BEGIN { printf "%.1f", (b - a) / 1e9 }')
  log "$(printf '  %-64s %7s s' "$name" "$seconds")"
}
random_hex() { node -e "process.stdout.write(require('node:crypto').randomBytes($1).toString('hex'))"; }
# Below the ephemeral range, where Windows reserves blocks of ports.
free_port() {
  node -e "
    const net = require('node:net');
    const tryPort = () => {
      const port = 20000 + Math.floor(Math.random() * 20000);
      const server = net.createServer().once('error', tryPort);
      server.listen(port, '127.0.0.1', () => server.close(() => console.log(port)));
    };
    tryPort();"
}
as_emma() { docker exec -i -u emma -w /home/emma "$host" bash -c "$1"; }
as_root() { docker exec -i "$host" bash -c "$1"; }
sql_root() { docker exec -i -e "MYSQL_PWD=$root_password" "$db" "$db_client" -h127.0.0.1 -uroot -N -B "$@"; }
sql() { sql_root "$database" -e "$1"; }
api() {
  DRILL_OWNER_EMAIL=$owner_email DRILL_OWNER_PASSWORD=$owner_password DRILL_TOTP_FILE="$out/secrets/$pass-totp.txt" \
    DRILL_PAYSTACK_SECRET=$paystack_key npx ts-node --transpile-only scripts/release/cpanel-drill-api.ts "$@"
}
# A field of the JSON on stdin, or nothing when it is not JSON (a Passenger error page, the sample app).
json_field() {
  node -e "
    let text = '';
    process.stdin.on('data', (chunk) => (text += chunk)).on('end', () => {
      let value;
      try { value = JSON.parse(text)$1; } catch { value = undefined; }
      process.stdout.write(value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value));
    });"
}
wait_until() { # wait_until <seconds> <description> <command...>: the command runs again each second
  local seconds=$1 what=$2 deadline
  shift 2
  deadline=$((SECONDS + seconds))
  until "$@" >/dev/null 2>&1; do
    ((SECONDS < deadline)) || fail "timed out after $seconds s waiting for $what"
    sleep 1
  done
}

# No -o /dev/null: with MSYS_NO_PATHCONV a Windows curl would get that path as it is.
get() { curl -s --max-time 60 "$base_url$1"; }
graphql_answer() { curl -s --max-time 60 -H 'Content-Type: application/json' --data '{"query":"{ storeFeatures { key } }"}' "$base_url/graphql"; }
ready() { [[ "$(get /health/ready)" == *'"status":"ok"'* ]]; }
# Passenger's loader names the process "Passenger NodeApp: <application root>".
app_pids() { as_root "ps -u emma -o pid=,args= | awk '/Passenger NodeApp/ {print \$1}'"; }
one_pid() { [[ "$(app_pids | wc -l)" == 1 ]]; }
two_pids() { [[ "$(app_pids | wc -l)" == 2 ]]; }
any_alive() { # any_alive <pid...>
  local pid
  for pid in "$@"; do as_root "kill -0 $pid 2>/dev/null" && return 0; done
  return 1
}
passenger_lines() { as_root "cat $passenger_log"; }
process_lines() { as_root "grep -F 'App $1 output' $passenger_log || true"; }
running_release() { passenger_lines | grep -o 'Release [^ ]* is ready' | tail -1 | cut -d' ' -f2; }

build_bundle() {
  npm run --silent release -- cpanel --allow-dirty
  bundle=$(ls -t release/emma-backend-*-cpanel.zip | head -1)
  echo "$bundle" >"$out/built-bundle"
}

build_host_image() { # build_host_image <mysql|mariadb>: the client package matches the server, as on a real host
  docker build -q -t "$image_prefix:$1" --build-arg "CLIENT=$1" --build-arg "ALMA_IMAGE=$alma_image" \
    --build-arg "PASSENGER_VERSION=$passenger_version" --build-arg "NODE_VERSION=$node_version" \
    --build-arg "NODE_SHA256=$node_sha256" - <<'EOF'
ARG ALMA_IMAGE
FROM ${ALMA_IMAGE}
ARG CLIENT
ARG PASSENGER_VERSION
ARG NODE_VERSION
ARG NODE_SHA256
# Passenger needs EPEL (rubygem-rack) and an /usr/bin/node package; the app runs on Node 24 below (PassengerNodejs).
# AlmaLinux's own repository, as in scripts/release/cpanel.Dockerfile.
RUN sed -i -e 's/^mirrorlist=/#mirrorlist=/' -e 's/^# *baseurl=/baseurl=/' /etc/yum.repos.d/almalinux*.repo \
  && dnf install -y epel-release \
  && dnf module enable -y nodejs:20 \
  && curl --fail -sSLo /etc/yum.repos.d/passenger.repo \
    https://oss-binaries.phusionpassenger.com/yum/definitions/el-passenger.repo \
  && dnf install -y --setopt=install_weak_deps=False httpd "passenger-${PASSENGER_VERSION}" \
    "mod_passenger-${PASSENGER_VERSION}" "${CLIENT}" unzip zip procps-ng cronie \
  && dnf clean all
# Node 24 where CloudLinux's alt-nodejs24 has it, checked against nodejs.org's SHASUMS256.
RUN mkdir -p /opt/alt/alt-nodejs24/root/usr \
  && curl -fsSLo /tmp/node.tar.xz "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz" \
  && echo "${NODE_SHA256}  /tmp/node.tar.xz" | sha256sum -c - \
  && tar -xJf /tmp/node.tar.xz -C /opt/alt/alt-nodejs24/root/usr --strip-components=1 --no-same-owner \
  && rm /tmp/node.tar.xz
# The account and what Setup Node.js App makes: the application root with a sample app.js, the Node 24 environment
# under ~/nodevenv and the node_modules link to it.
RUN useradd --create-home emma && chmod 711 /home/emma \
  && mkdir -p /home/emma/public_html /home/emma/emma-api /home/emma/nodevenv/emma-api/24/bin \
    /home/emma/nodevenv/emma-api/24/lib/node_modules \
  && ln -s /opt/alt/alt-nodejs24/root/usr/bin/node /home/emma/nodevenv/emma-api/24/bin/node \
  && ln -s /home/emma/nodevenv/emma-api/24/lib/node_modules /home/emma/emma-api/node_modules \
  && printf '%s\n' "const http = require('http');" \
    "http.createServer((req, res) => res.end('It works!')).listen();" >/home/emma/emma-api/app.js \
  && chown -R emma:emma /home/emma
# As the Node.js Selector configures it in .htaccess; PoolIdleTime longer than the drill, so only the drill stops it.
COPY <<'CONF' /etc/httpd/conf.d/emma.conf
LogFormat "%a \"%r\" %>s" drill
<VirtualHost *:80>
  ServerName localhost
  DocumentRoot /home/emma/public_html
  CustomLog /var/log/httpd/drill_access.log drill
  PassengerAppRoot /home/emma/emma-api
  PassengerBaseURI /
  PassengerNodejs /home/emma/nodevenv/emma-api/24/bin/node
  PassengerAppType node
  PassengerStartupFile app.js
  PassengerAppEnv production
  PassengerUser emma
  PassengerGroup emma
  PassengerFriendlyErrorPages off
  <Directory /home/emma/public_html>
    Require all granted
    AllowOverride All
  </Directory>
</VirtualHost>
PassengerPoolIdleTime 3600
# The app's output (open source Passenger has no per-app log file; CloudLinux's build has, as Setup Node.js App shows).
PassengerLogFile /var/log/passenger.log
CONF
EXPOSE 80
CMD ["/usr/sbin/httpd", "-DFOREGROUND"]
EOF
}

start_database() { # start_database <mysql84|mariadb1011>
  case "$1" in
    mysql84) docker run -d --name "$db" --network "$network" -e "MYSQL_ROOT_PASSWORD=$root_password" mysql:8.4 >/dev/null ;;
    mariadb1011) docker run -d --name "$db" --network "$network" -e "MARIADB_ROOT_PASSWORD=$root_password" mariadb:10.11 >/dev/null ;;
  esac
  # Over TCP: the image's first-start setup runs a server without networking, then restarts it.
  wait_until 180 "the database server" sql_root -e 'SELECT 1'
  # As cPanel's MySQL Databases does: a database with the server's defaults and a user with rights on it only, here
  # with a connection limit as shared hosts set one. Each pass shows a host that refuses the guard triggers: MySQL's
  # binary log refuses them a user with ALL PRIVILEGES; on MariaDB (no binary log) the user lacks TRIGGER.
  local privileges='ALL PRIVILEGES'
  [[ "$1" == mysql84 ]] || privileges='SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, ALTER, INDEX, REFERENCES,
    CREATE TEMPORARY TABLES, LOCK TABLES, EXECUTE, CREATE VIEW, SHOW VIEW, CREATE ROUTINE, ALTER ROUTINE, EVENT'
  sql_root -e "CREATE DATABASE $database;
    CREATE USER '$db_user'@'%' IDENTIFIED BY '$db_password' WITH MAX_USER_CONNECTIONS 20;
    GRANT $privileges ON $database.* TO '$db_user'@'%';"
  sql_root -e "SELECT VERSION(), @@log_bin, @@character_set_server, @@collation_server"
}

apache_answers() { curl -s --max-time 30 "http://127.0.0.1:$http_port/" >/dev/null; }

start_host() {
  # cron runs as on a host, so the Cron Jobs entry fires; the first request starts the sample app.
  docker run -d --name "$host" --network "$network" -p "127.0.0.1:$http_port:80" "$image_prefix:$client" \
    sh -c 'crond && exec /usr/sbin/httpd -DFOREGROUND' >/dev/null
  wait_until 60 "Apache" apache_answers
  as_root "passenger -v | head -1; httpd -v | head -1; $node -v; curl -s http://127.0.0.1/"
}

# The load test's stand-ins (ops/loadtest/stubs/): Paystack over TLS, reached as api.paystack.co on the drill's
# network with a certificate from a CA made at their start, and Resend over HTTP (RESEND_BASE_URL), which logs each
# email's recipient and subject and answers after the delay set on /control.
start_stubs() {
  docker build -q -t "$stubs_image" ops/loadtest/stubs
  if $uat; then
    docker run -d --name "$stubs" --network "$network" --network-alias api.paystack.co \
      --network-alias smsc.hubtel.com --network-alias api.cloudinary.com -e STUB_KEEP_CONTENT=1 \
      -p "127.0.0.1:$stubs_port:8080" "$stubs_image" >/dev/null
  else
    docker run -d --name "$stubs" --network "$network" --network-alias api.paystack.co "$stubs_image" >/dev/null
  fi
  wait_until 60 "the stand-ins" docker exec "$stubs" wget -qO- http://127.0.0.1:8080/health
  docker exec "$stubs" cat /certs/ca.crt | as_root "cat >$stub_ca && chmod 644 $stub_ca"
  as_root "curl -sf --cacert $stub_ca https://api.paystack.co/transaction"
}

# Setup Node.js App's environment variables, which it writes into the site's .htaccess: the stand-in's CA, which Node
# reads when the process starts (so in Passenger's environment, never .env).
app_environment() { as_emma "printf 'SetEnv NODE_EXTRA_CA_CERTS %s\n' $stub_ca >$htaccess && cat $htaccess"; }

stub_log() { as_root "curl -sf http://$stubs:8080/emails"; }
stub_count() { stub_log | node -p "JSON.parse(require('fs').readFileSync(0, 'utf8')).length"; }
emails_beyond() { (($(stub_count) > $1)); }
stub_delay() { as_root "curl -sf -X POST -d '{\"emailDelayMs\": $1}' http://$stubs:8080/control" >/dev/null; }
job_status_is() { [[ "$(sql "SELECT status FROM BackgroundJob WHERE queue = '$1' AND id = '$2'")" == "$3" ]]; }
tick_ran() { [[ "$(sql "SELECT lastRunAt = '$1' FROM JobSchedule WHERE name = 'imports.purge'")" == 1 ]]; }
tick_job_completed() {
  (($(sql "SELECT COUNT(*) FROM BackgroundJob WHERE queue = 'maintenance' AND name = 'imports.purge' AND status = 'COMPLETED'") >= 1))
}

# A build machine's work, done in the host container for speed: releases 2 and 3 are release 1 under other tags, 2
# with a new migration, 3 with that one and one that fails. Zipped in the bundle's order (scripts/release/cpanel.Dockerfile).
make_releases() {
  tag2="$(date -u +%Y%m%d-%H%M)-drill2"
  tag3="$(date -u +%Y%m%d-%H%M)-drill3"
  name2="emma-backend-$tag2-cpanel"
  name3="emma-backend-$tag3-cpanel"
  as_root "set -e; rm -rf /tmp/rel && mkdir /tmp/rel && cd /tmp/rel && unzip -q /tmp/$name1.zip
    release() { # release <from name> <to name> <from tag> <to tag>
      mv releases/\$1 releases/\$2
      sed -i \"s/\$3/\$4/g\" releases/\$2/RELEASE.json app.js package.json
      touch tmp/restart.txt
      rm -f /tmp/\$2.zip
      zip -q -r -y -X /tmp/\$2.zip releases && zip -q -X /tmp/\$2.zip package.json app.js && zip -q -X /tmp/\$2.zip tmp/restart.txt
    }
    mkdir releases/$name1/prisma/mysql/migrations/$update_migration
    printf '%s\n' 'CREATE TABLE \`DrillUpdate\` (\`id\` INTEGER NOT NULL, PRIMARY KEY (\`id\`)) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;' \
      >releases/$name1/prisma/mysql/migrations/$update_migration/migration.sql
    release $name1 $name2 $tag1 $tag2
    mkdir releases/$name2/prisma/mysql/migrations/$broken_migration
    printf '%s\n' 'ALTER TABLE \`NoSuchTable\` ADD COLUMN \`drill\` INTEGER NULL;' \
      >releases/$name2/prisma/mysql/migrations/$broken_migration/migration.sql
    release $name2 $name3 $tag2 $tag3
    cd / && rm -rf /tmp/rel && ls -l /tmp/$name2.zip /tmp/$name3.zip"
}

# File Manager: Upload the zip into the application root, then Extract it there, overwriting what it holds. Extracting
# writes tmp/restart.txt last, which restarts the application at its next request.
upload() { docker cp "$1" "$host:/tmp/$(basename "$1")"; }
extract() { # extract <zip in the host's /tmp>
  local file
  file=$(basename "$1")
  as_root "install -o emma -g emma -m 644 $1 $app_root/$file"
  as_emma "cd $app_root && unzip -o -q $file && rm $file && ls -A"
}
# Setup Node.js App: Restart.
restart() { as_emma "touch $app_root/tmp/restart.txt"; }
wait_ready() { wait_until "${1:-900}" "the application to be set up and ready" ready; }

first_start() {
  local answer
  wait_until 120 "the first start's answer" settings_refused
  answer=$(graphql_answer)
  echo "$answer"
  [[ "$(json_field '.errors[0].extensions.code' <<<"$answer")" == SERVICE_UNAVAILABLE ]] || fail "not SERVICE_UNAVAILABLE"
  [[ "$(json_field '.errors[0].extensions.step' <<<"$answer")" == settings ]] || fail "the failed step is not settings"
  [[ "$(json_field '.errors[0].extensions.missing' <<<"$answer")" == *DATABASE_URL* ]] || fail "DATABASE_URL not named"
  [[ "$(get /health/live)" == *'"setup":"failed"'* ]] || fail "/health/live does not answer 200 during setup"
  [[ "$(get /health/ready)" == *'"reason":"SETUP_FAILED"'* ]] || fail "/health/ready does not answer 503 SETUP_FAILED"
  [[ "$(as_emma "stat -c '%a' $app_root/.env")" == 600 ]] || fail ".env is not mode 600"
  [[ "$(as_emma "readlink $app_root/node_modules")" == /home/emma/nodevenv/emma-api/24/lib/node_modules ]] ||
    fail "the zip replaced the selector's node_modules link"
  log "  first start: .env written (600); /graphql and /health/ready 503 SETUP_FAILED at settings naming $(json_field '.errors[0].extensions.missing.length' <<<"$answer") values; /health/live 200"
}
settings_refused() { [[ "$(graphql_answer)" == *'"reason":"SETUP_FAILED","step":"settings"'* ]]; }

# File Manager: Edit .env, filling in its empty values. Double quotes, since an unquoted # starts a comment.
fill_env() {
  local encoded url
  encoded=$(node -p "encodeURIComponent(process.argv[1])" "$db_password")
  url="mysql://$db_user:$encoded@$db:3306/$database?connectionLimit=5"
  [[ "$client" == mariadb ]] || url="$url&allowPublicKeyRetrieval=true"
  # UAT: the providers' stand-ins answer Hubtel and Paystack too; fake credentials, a random secret as an operator's.
  if $uat; then
    export ENV_HUBTEL_CLIENT_ID=uat-hubtel-client ENV_HUBTEL_CLIENT_SECRET="$(random_hex 16)" \
      ENV_HUBTEL_SENDER_ID='Emma UAT' ENV_PAYSTACK_SECRET_KEY=$paystack_key
  fi
  ENV_DATABASE_URL=$url ENV_OWNER_EMAIL=$owner_email ENV_OWNER_NAME='Drill Owner' ENV_OWNER_PASSWORD=$owner_password \
    ENV_FRONTEND_URL=https://shop.drill.example.com ENV_ALLOWED_ORIGINS=https://shop.drill.example.com \
    ENV_RESEND_API_KEY="re_drill_$(random_hex 12)" ENV_RESEND_FROM_EMAIL=shop@drill.example.com \
    ENV_CLOUDINARY_CLOUD_NAME=drill-cloud ENV_CLOUDINARY_API_KEY=drill-cloudinary-key \
    ENV_CLOUDINARY_API_SECRET="$(random_hex 16)" ENV_GOOGLE_CLIENT_ID=drill-google-client \
    ENV_GOOGLE_CLIENT_SECRET="$(random_hex 16)" ENV_FACEBOOK_APP_ID=drill-facebook-app \
    ENV_FACEBOOK_APP_SECRET="$(random_hex 16)" ENV_RESEND_BASE_URL="http://$stubs:8080" \
    node -e "process.stdout.write(JSON.stringify(Object.fromEntries(Object.entries(process.env)
      .filter(([key]) => key.startsWith('ENV_')).map(([key, value]) => [key.slice(4), value]))))" |
    docker exec -i -u emma "$host" "$node" -e "
      const fs = require('node:fs');
      const file = '$app_root/.env';
      let text = fs.readFileSync(file, 'utf8');
      for (const [key, value] of Object.entries(JSON.parse(fs.readFileSync(0, 'utf8')))) {
        const empty = new RegExp('^' + key + '=\$', 'm');
        const line = key + '=\"' + value + '\"';
        text = empty.test(text) ? text.replace(empty, () => line) : text.replace(/\n*\$/, '\n') + line + '\n';
      }
      fs.writeFileSync(file, text);
      console.log('filled in', text.split('\n').filter((l) => /^[A-Z_]+=\"/.test(l)).length, 'values');"
}

# Two processes at once, as a host's Passenger may run (PassengerMinInstances is the host's setting: .htaccess may not
# set it). A graceful Apache restart applies it; the Restart after it starts the processes anew.
processes() { # processes <1|2>
  as_root "sed -i '/PassengerMinInstances/d' /etc/httpd/conf.d/emma.conf
    if (($1 > 1)); then sed -i 's#^  PassengerAppEnv production#  PassengerMinInstances $1\n&#' /etc/httpd/conf.d/emma.conf; fi
    httpd -k graceful"
}

setup_with_two_processes() {
  local -a old
  local answer="" step seen="" deadline=$((SECONDS + 1800)) not_json=0 pids migrated waited
  mapfile -t old < <(app_pids)
  processes 2
  restart
  until ready; do
    ((SECONDS < deadline)) || fail "setup was not done in 30 minutes; last answer: $answer"
    answer=$(graphql_answer)
    step=$(json_field '.errors[0].extensions.step' <<<"$answer")
    if [[ "$answer" != '{'* ]]; then
      ((++not_json < 30)) || fail "no answer from the application for a minute: $answer"
    elif [[ "$answer" == *SETUP_IN_PROGRESS* ]]; then
      not_json=0
      [[ " $seen " == *" $step "* ]] || seen="$seen $step"
    elif [[ "$answer" == *SETUP_FAILED* ]] && ! any_alive "${old[@]}"; then
      fail "setup failed: $(json_field '.errors[0].message' <<<"$answer")"
    else
      not_json=0
    fi
    sleep 2
  done
  wait_until 180 "a second application process" two_pids
  pids=$(app_pids | tr '\n' ' ')
  migrated=$(passenger_lines | grep -c '"message":"Applied ' || true)
  waited=$(passenger_lines | grep -c 'waiting for another process to finish setting up' || true)
  echo "steps answered in progress:$seen; processes: $pids; migrations applied by $migrated process(es); $waited waited"
  ((migrated == 1)) || fail "the migrations were applied by $migrated processes"
  ((waited >= 1)) || fail "no second process waited for the setup lock"
  [[ "$seen" == *migrate* ]] || fail "/graphql never answered SETUP_IN_PROGRESS during the migrations"
  log "  setup: two processes ($pids); one applied the migrations (503 SETUP_IN_PROGRESS at:$seen), the other waited for its lock"
}

check_setup_results() {
  local secrets owners refusal
  secrets=$(as_emma "grep -cE '^(JWT_SECRET|JWT_REFRESH_SECRET|JWT_RESET_SECRET|MFA_ENCRYPTION_KEY|PAYMENT_CONFIG_ENCRYPTION_KEY)=[0-9a-f]{64}\$' $app_root/.env")
  ((secrets == 5)) || fail "the app made $secrets of the 5 secrets into .env"
  [[ "$(as_emma "stat -c '%a' $app_root/.env")" == 600 ]] || fail ".env is not mode 600"
  owners=$(sql "SELECT COUNT(*) FROM StoreMembership m JOIN StaffRole r ON r.id = m.roleId WHERE r.key = 'OWNER'")
  ((owners == 1)) || fail "expected one Owner, found $owners"
  [[ "$(sql "SELECT COUNT(*) FROM AuditLog WHERE action = 'BOOTSTRAP_OWNER'")" == 1 ]] || fail "the Owner was not audited"
  refusal=$(passenger_lines | grep -o -m1 'Guard triggers not installed: the host refuses triggers ([^.]*' || true)
  [[ -n "$refusal" ]] || fail "the guard refusal was not logged"
  [[ "$(sql "SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = '$database'")" == 0 ]] ||
    fail "guard triggers exist although the host refuses them"
  log "  setup made the 5 secrets into .env (600) and created the Owner (audited); ${refusal#Guard triggers not installed: }), logged, setup completed"
}

one_process_and_reminder() {
  processes 1
  restart
  # Passenger starts a process at the next request.
  wait_ready 300
  wait_until 300 "one application process" one_pid
  [[ "$(process_lines "$(app_pids)" | grep -c 'OWNER_PASSWORD is still set in .env')" -ge 1 ]] ||
    fail "the new process did not remind to remove OWNER_PASSWORD"
  log "  restarted with one process: its log reminds to remove OWNER_PASSWORD from .env"
}

keepalive_cron() { # Cron Jobs: the keep-alive, every minute here (every 5 minutes on a store)
  as_emma "printf '%s\n' '* * * * * curl -fsS --max-time 60 http://127.0.0.1/health/live >/dev/null' | crontab -"
  wait_until 150 "the keep-alive cron job's request" cron_request_seen
  log "  Cron Jobs: the keep-alive entry requested /health/live through Apache"
}
cron_request_seen() { as_root "grep -q '^127.0.0.1 \"GET /health/live' /var/log/httpd/drill_access.log"; }

check_client_address() {
  local seen spoofed apache_ip
  api sign-in "$base_url"
  api sign-in "$base_url" 203.0.113.7
  apache_ip=$(as_root "awk '/POST \\/graphql/ {ip = \$1} END {print ip}' /var/log/httpd/drill_access.log")
  seen=$(sql "SELECT JSON_UNQUOTE(JSON_EXTRACT(details, '\$.ip')) FROM AuditLog WHERE action = 'SIGN_IN' ORDER BY createdAt, id LIMIT 1")
  spoofed=$(sql "SELECT JSON_UNQUOTE(JSON_EXTRACT(details, '\$.ip')) FROM AuditLog WHERE action = 'SIGN_IN' ORDER BY createdAt DESC, id DESC LIMIT 1")
  echo "apache saw $apache_ip; the app recorded $seen, then with X-Forwarded-For 203.0.113.7: $spoofed"
  [[ -n "$apache_ip" && "$seen" == "$apache_ip" ]] || fail "the app saw $seen as the client, Apache saw $apache_ip"
  [[ "$spoofed" == "$apache_ip" ]] || fail "a client-sent X-Forwarded-For moved the app's client address to $spoofed"
  log "  sign-in: the Owner (password with # in .env) audited with the client address Apache saw ($apache_ip), X-Forwarded-For ignored"
}

check_event() {
  local event alert job
  api low-stock "$base_url"
  event=$(sql "SELECT id FROM OutboxEvent WHERE type = 'inventory.low_stock.v1' ORDER BY createdAt DESC LIMIT 1")
  [[ -n "$event" ]] || fail "createProduct recorded no inventory.low_stock.v1"
  wait_until 60 "the low-stock event's job" job_status_is notifications "$event" COMPLETED
  alert=$(sql "SELECT status FROM LowStockAlert WHERE eventId = '$event'")
  job=$(sql "SELECT CONCAT(attemptsMade, ' attempt(s)') FROM BackgroundJob WHERE queue = 'notifications' AND id = '$event'")
  [[ "$alert" == PENDING ]] || fail "no pending low-stock alert for event $event"
  [[ "$(sql "SELECT publishedAt IS NOT NULL FROM OutboxEvent WHERE id = '$event'")" == 1 ]] || fail "event not published"
  one_pid || fail "expected one application process, found $(app_pids | tr '\n' ' ')"
  log "  event: inventory.low_stock.v1 relayed and its job completed ($job) by the one application process; alert PENDING"
}

check_scheduled_job() {
  local tick
  tick=$(sql "SELECT DATE_FORMAT(DATE_SUB(nextRunAt, INTERVAL 1 DAY), '%Y-%m-%d %H:%i:%s.%f') FROM JobSchedule WHERE name = 'imports.purge'")
  [[ -n "$tick" ]] || fail "no imports.purge schedule: the process did not upsert its schedules"
  sql "UPDATE JobSchedule SET nextRunAt = '$tick' WHERE name = 'imports.purge'"
  wait_until 60 "the missed imports.purge tick" tick_ran "$tick"
  wait_until 30 "the tick's job" tick_job_completed
  log "  scheduled job: a missed imports.purge tick ran once, as the schedule's lastRunAt and a completed job show"
}

check_paid_order() {
  local pid order_id customer sent
  pid=$(app_pids)
  # As the account: Docker gives root no CAP_SYS_PTRACE, which reading another user's environment needs.
  [[ "$(as_emma "tr '\\0' '\\n' </proc/$pid/environ | grep -c '^NODE_EXTRA_CA_CERTS=$stub_ca\$'")" == 1 ]] ||
    fail "NODE_EXTRA_CA_CERTS did not reach the application's environment"
  sent=$(stub_count)
  api order "$base_url" | tee "$out/order.txt"
  order_id=$(sed -n 's/^orderId=\([^ ]*\).*/\1/p' "$out/order.txt")
  customer=$(sed -n 's/^customer=//p' "$out/order.txt")
  [[ -n "$order_id" && -n "$customer" ]] || fail "the order step printed no order"
  [[ "$(sql "SELECT status FROM \`Order\` WHERE id = '$order_id'")" == CONFIRMED ]] || fail "order $order_id is not CONFIRMED"
  [[ "$(sql "SELECT COUNT(*) FROM PaymentAttempt a JOIN PaymentIntent i ON i.id = a.intentId
    WHERE i.orderId = '$order_id' AND a.status = 'CAPTURED' AND a.provider = 'PAYSTACK' AND i.status = 'CAPTURED'")" == 1 ]] ||
    fail "order $order_id has no captured Paystack payment"
  wait_until 120 "the customer's emails to be sent" customer_emails_sent "$customer"
  sql "SELECT templateKey, status, providerMessageId IS NOT NULL FROM Notification n JOIN \`User\` u ON u.id = n.userId
    WHERE u.email = '$customer' AND n.channel = 'EMAIL' ORDER BY n.createdAt" | tee "$out/order-emails.txt"
  (($(stub_count) - sent >= $(wc -l <"$out/order-emails.txt"))) || fail "fewer emails reached the Resend stand-in than were SENT"
  stub_log | node -e "
    const emails = JSON.parse(require('fs').readFileSync(0, 'utf8')).filter((e) => [].concat(e.to).includes(process.argv[1]));
    console.log(emails.map((e) => e.subject).join(' | '));" "$customer" | tee "$out/order-subjects.txt"
  order_number=$(sed -n 's/^orderId=[^ ]* orderNumber=\([^ ]*\).*/\1/p' "$out/order.txt")
  paid_order=$order_id
  log "  paid order: $order_number CONFIRMED by the signed webhook, its Paystack payment CAPTURED; $(wc -l <"$out/order-emails.txt") emails to the customer SENT ($(sed 's/\t.*//' "$out/order-emails.txt" | tr '\n' ' ')) and received by the Resend stand-in"
  sed -n 's/^step \(.*\)/    \1/p' "$out/order.txt" | tee -a "$report"
}
customer_emails_sent() { # customer_emails_sent <email>: order placed and payment received, every email row SENT
  local rows
  rows=$(sql "SELECT SUM(n.status = 'SENT'), SUM(n.status <> 'SENT'), SUM(n.templateKey LIKE 'payment.%' AND n.status = 'SENT')
    FROM Notification n JOIN \`User\` u ON u.id = n.userId WHERE u.email = '$1' AND n.channel = 'EMAIL'")
  [[ "$rows" =~ ^([0-9]+)[[:space:]]+0[[:space:]]+([1-9][0-9]*)$ ]] && ((BASH_REMATCH[1] >= 2))
}
check_paid_order_kept() { # check_paid_order_kept <what>
  [[ "$(sql "SELECT status FROM \`Order\` WHERE id = '$paid_order'")" == CONFIRMED ]] ||
    fail "$1: the paid order $order_number is gone or no longer CONFIRMED"
  log "  $1: the paid order $order_number is still CONFIRMED"
}

measure_process() {
  local pid
  pid=$(app_pids)
  pid=${pid%%$'\n'*}
  as_root "ps -o rss=,nlwp= -p $pid" | awk '{printf "  process: %.0f MB resident, %d threads (UV_THREADPOOL_SIZE=4)\n", $1 / 1024, $2}' |
    tee -a "$report"
}

# Passenger stops a process (idle, restart, detach) by closing its stdin once no request is open, then kills it 60 s
# later (PROCESS_SHUTDOWN_TIMEOUT). The app must let the job in flight finish, then exit (P12-C.1).
exit_received_ms() { # the time process $1 logged Passenger's stop, in ms
  process_lines "$1" | grep -F 'Passenger exit received' | tail -1 |
    node -p "Date.parse(/\"timestamp\":\"([^\"]+)\"/.exec(require('fs').readFileSync(0, 'utf8'))[1])"
}

check_stop_with_job_in_flight() {
  local pid sent job exit_ms gone_ms respond_ms
  pid=$(app_pids)
  [[ $(wc -w <<<"$pid") == 1 ]] || fail "expected one application process, found: $pid"
  stub_delay 20000
  sent=$(stub_count)
  api forgot-password "$base_url"
  wait_until 30 "the reset email at the Resend stand-in" emails_beyond "$sent"
  job=$(sql "SELECT id FROM BackgroundJob WHERE queue = 'notifications' AND name = 'email.password_reset.v1' AND status = 'ACTIVE'")
  [[ -n "$job" ]] || fail "the reset email job is not in flight"
  echo "job $job in flight in process $pid; detaching the process"
  as_root "passenger-config detach-process $pid"
  as_root "for _ in \$(seq 1200); do kill -0 $pid 2>/dev/null || break; sleep 0.1; done; date +%s%3N" >"$out/gone-ms"
  as_root "! kill -0 $pid 2>/dev/null" || fail "process $pid still runs 120 s after Passenger detached it"
  gone_ms=$(cat "$out/gone-ms")
  exit_ms=$(exit_received_ms "$pid") || fail "process $pid never logged Passenger's stop"
  respond_ms=$(stub_log | node -p "JSON.parse(require('fs').readFileSync(0, 'utf8')).at(-1).respondedAt ?? 'none'")
  stub_delay 0
  echo "stop received at $exit_ms, email answered at $respond_ms, process gone at $gone_ms"
  [[ "$respond_ms" != none ]] || fail "the email was never answered"
  ((exit_ms < respond_ms)) || fail "Passenger's stop came after the job had finished: nothing was in flight"
  ((respond_ms <= gone_ms)) || fail "the process exited before the job in flight finished"
  process_lines "$pid" | grep -F "\"jobId\":\"$job\"" | grep -qF 'Email sent' ||
    fail "process $pid did not log the email of job $job as sent"
  [[ -z "$(sql "SELECT status FROM BackgroundJob WHERE queue = 'notifications' AND id = '$job' AND status <> 'COMPLETED'")" ]] ||
    fail "job $job did not complete"
  (($(stub_count) == sent + 1)) || fail "the email went out more than once"
  log "  Passenger stop: stdin closed with an email job in flight; the job finished $(((respond_ms - exit_ms) / 1000)) s later, then the process exited after $((gone_ms - respond_ms)) ms (Passenger kills at 60 s)"
}

update_with_migration() {
  local dumps dump
  extract "/tmp/$name2.zip"
  restart
  wait_until 900 "release $tag2 to be ready" release_ready "$tag2"
  [[ "$(sql "SELECT COUNT(*) FROM _prisma_migrations WHERE migration_name = '$update_migration' AND finished_at IS NOT NULL")" == 1 ]] ||
    fail "the update's migration is not applied"
  dumps=$(as_emma "ls $app_root/backups")
  dump=$(grep -m1 "before-$tag2.sql.gz" <<<"$dumps") || fail "no backup before the update in backups/: $dumps"
  [[ "$(as_emma "stat -c '%a' $app_root/backups")" == 700 ]] || fail "backups/ is not mode 700"
  as_emma "gzip -dc $app_root/backups/$dump | tail -1" | grep -q '^-- Dump completed' || fail "the backup $dump is incomplete"
  log "  update: release $tag2 ready, its migration applied after backups/$dump (folder 700, dump complete)"
}
release_ready() { ready && [[ "$(running_release)" == "$1" ]]; }

failed_update() {
  local answer pid
  extract "/tmp/$name3.zip"
  restart
  wait_until 900 "setup to fail at the broken migration" migration_refused
  answer=$(graphql_answer)
  echo "$answer"
  [[ "$(json_field '.errors[0].extensions.migration' <<<"$answer")" == "$broken_migration" ]] ||
    fail "the 503 does not name $broken_migration"
  [[ "$(json_field '.errors[0].message' <<<"$answer")" == *NoSuchTable* ]] || fail "the 503 does not give the database's error"
  [[ "$(get /health/ready)" == *'"reason":"SETUP_FAILED"'* ]] || fail "/health/ready is not 503 SETUP_FAILED"
  pid=$(passenger_lines | grep 'Setup failed at migrate' | tail -1 | sed -n 's/^App \([0-9]*\) output.*/\1/p')
  [[ -n "$pid" ]] || fail "the log does not say the migration failed"
  process_lines "$pid" >"$out/failed-process.txt"
  if grep -qE 'Starting Nest application|Running background jobs' "$out/failed-process.txt"; then
    fail "process $pid started the application or background work after the failed migration"
  fi
  log "  failed update: /graphql and /health/ready 503 SETUP_FAILED at migrate naming $broken_migration and the database's error; logged; no application or background work started"
}
migration_refused() { [[ "$(graphql_answer)" == *'"reason":"SETUP_FAILED","step":"migrate"'* ]]; }

recover_failed_update() {
  local dump tables
  dump=$(as_emma "ls $app_root/backups | grep 'before-$tag3.sql.gz' | tail -1")
  [[ -n "$dump" ]] || fail "no backup before release $tag3"
  # phpMyAdmin: drop every table of the database, then import the backup taken before the update.
  # MySQL cuts GROUP_CONCAT at 1,024 characters by default.
  tables=$(sql "SET SESSION group_concat_max_len = 1000000;
    SELECT GROUP_CONCAT(CONCAT('\`', TABLE_NAME, '\`')) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '$database'")
  sql "SET FOREIGN_KEY_CHECKS = 0; DROP TABLE $tables;"
  as_root "gzip -dc $app_root/backups/$dump" | sql_root "$database"
  # File Manager: extract the previous release's zip; Setup Node.js App: Restart.
  extract "/tmp/$name2.zip"
  restart
  wait_until 900 "release $tag2 to be ready again" release_ready "$tag2"
  [[ "$(sql "SELECT COUNT(*) FROM _prisma_migrations WHERE migration_name = '$broken_migration'")" == 0 ]] ||
    fail "the failed migration is still recorded"
  api health "$base_url"
  log "  recovery: tables dropped and backups/$dump imported (phpMyAdmin), release $tag2's zip extracted, restarted: ready"
}

rollback() {
  extract "/tmp/$name1.zip"
  restart
  wait_until 900 "release $tag1 to be ready" release_ready "$tag1"
  passenger_lines | grep -q "migrations this release does not know.*$update_migration" ||
    fail "the rollback did not log the update's migration as unknown"
  api health "$base_url"
  log "  rollback: release $tag1's zip extracted again, restarted: ready on the newer schema (its migration logged as unknown)"
}

# The runbook's appendix, for hosts with a shell: not part of the no-shell path above.
run_check_host() {
  printf '%s\n' "$db" 3306 "$database" "$db_user" "$db_password" |
    as_emma "bash $app_root/releases/$name1/check-host.sh" | tee "$out/check-host.txt"
}

check_host_verdicts() {
  grep -q 'OK    Node 24 is offered' "$out/check-host.txt" || fail "check-host.sh did not find Node 24"
  grep -q 'OK    WebAssembly memory can be reserved' "$out/check-host.txt" || fail "check-host.sh: WebAssembly"
  grep -q 'is supported' "$out/check-host.txt" || fail "check-host.sh did not accept the database version"
  grep -q 'Connections for this user *20' "$out/check-host.txt" || fail "check-host.sh missed the user's connection limit"
  if grep -qF "$db_password" "$out/check-host.txt"; then fail "check-host.sh printed the database password"; fi
  log "  appendix check-host.sh: $(grep -c '^  OK' "$out/check-host.txt") OK, $(grep -c '^  WARN' "$out/check-host.txt") WARN, \
no FAIL; triggers: $(grep -o -m1 'the guard triggers can likely be installed\|will refuse the guard triggers\|no TRIGGER privilege' "$out/check-host.txt")"
}

check_native_modules() {
  as_emma "cd $app_root/releases/$name1 && $node -e \"
    require('bcrypt').compareSync('x', require('bcrypt').hashSync('x', 4)) || process.exit(1);
    require('sharp')({ create: { width: 2, height: 2, channels: 3, background: '#fff' } }).png().toBuffer()
      .then((png) => console.log('bcrypt and sharp load; sharp wrote a', png.length, 'byte PNG'));\""
}

# UAT: the setup as on a store, then the demo store in place of the first start's Owner (the seed needs a database
# without users), then a restart so the application serves what the seed wrote.
uat_setup() {
  processes 1
  restart
  wait_ready 1800
}
uat_seed() {
  local env_file
  env_file=$(as_emma "cat $app_root/.env")
  # File Manager's edits are KEY="value"; the secrets the first start makes are KEY=value.
  env_value() { sed -n "s/^$1=//p" <<<"$env_file" | sed 's/^"\(.*\)"$/\1/'; }
  sql "DELETE FROM AuditLog; DELETE FROM StoreMembership; DELETE FROM User;"
  UAT_DATABASE_URL=$(env_value DATABASE_URL) UAT_MFA_ENCRYPTION_KEY=$(env_value MFA_ENCRYPTION_KEY) \
    bash scripts/release/uat-seed.sh "$network" mysql "tmp/uat/cpanel-$pass"
  # As the runbook says once the store has an Owner: OWNER_PASSWORD out of .env.
  as_emma "sed -i '/^OWNER_PASSWORD=/d' $app_root/.env"
  restart
  wait_ready 300
}
uat_pass() {
  timed "host image: AlmaLinux 8, Apache, Passenger, Node 24, $client client" build_host_image "$client"
  timed "MySQL Databases: $pass, a database and a user with rights on it" start_database "$pass"
  timed "host: Apache, Passenger, cron; Setup Node.js App's sample app" start_host
  timed "the stand-ins: Paystack, Hubtel, Cloudinary, Resend" start_stubs
  timed "Setup Node.js App: environment variable NODE_EXTRA_CA_CERTS" app_environment
  timed "File Manager: upload the release" upload "$bundle"
  timed "File Manager: extract the release into the application root" extract "/tmp/$name1.zip"
  timed "first start: .env written, 503 naming the missing settings" first_start
  timed "File Manager: edit .env" fill_env
  timed "Restart: the first start sets the store up" uat_setup
  timed "uat: demo store seeded (scripts/release/uat-seed.sh), Restart" uat_seed
  timed "Cron Jobs: the keep-alive" keepalive_cron
  timed "health, GraphQL, through Apache and Passenger" api health "$base_url"
  log "  UAT environment ready: $base_url, messages http://127.0.0.1:$stubs_port/{emails,sms}"
  log "  sign-in details: tmp/uat/cpanel-$pass/demo-accounts.md"
}

drill_pass() { # drill_pass <mysql84|mariadb1011>
  local pass=$1
  if $uat; then
    network=emma-uat-cpanel-$pass
    host=$network-host
    db=$network-db
    stubs=$network-stubs
  fi
  client=mariadb
  [[ "$pass" == mysql84 ]] && client=mysql
  db_client=$client
  root_password=$(random_hex 16)
  db_password="Drill-$(random_hex 8)@p%s"
  owner_email="owner-$(random_hex 4)@drill.example.com"
  owner_password="Drill-$(random_hex 8)-Aa1#"
  paystack_key="sk_test_$(random_hex 20)"
  http_port=$(free_port)
  if $uat; then
    case "$pass" in
      mysql84) http_port=18081 stubs_port=18091 ;;
      mariadb1011) http_port=18082 stubs_port=18092 ;;
    esac
  fi
  base_url="http://127.0.0.1:$http_port"
  mkdir -p "$out/secrets"
  printf 'root %s\nstore %s\nowner %s %s\npaystack %s\n' "$root_password" "$db_password" "$owner_email" \
    "$owner_password" "$paystack_key" >"$out/secrets/$pass.txt"
  log ""
  log "Pass $pass: $db (users root and $db_user), $host (Apache + Passenger $passenger_version on :$http_port)"

  remove_pass_containers
  docker network inspect "$network" >/dev/null 2>&1 || docker network create "$network" >/dev/null
  if $uat; then
    uat_pass
    return
  fi
  timed "host image: AlmaLinux 8, Apache, Passenger, Node 24, $client client" build_host_image "$client"
  timed "MySQL Databases: $pass, a database and a user with rights on it" start_database "$pass"
  timed "host: Apache, Passenger, cron; Setup Node.js App's sample app" start_host
  timed "the load test's Paystack and Resend stand-ins" start_stubs
  timed "Setup Node.js App: environment variable NODE_EXTRA_CA_CERTS" app_environment
  timed "File Manager: upload release 1" upload "$bundle"
  timed "releases 2 (a new migration) and 3 (a broken one)" make_releases
  timed "File Manager: extract release 1 into the application root" extract "/tmp/$name1.zip"
  timed "first start: .env written, 503 naming the missing settings" first_start
  timed "File Manager: edit .env" fill_env
  timed "Restart: setup with two Passenger processes" setup_with_two_processes
  timed "the setup's results: secrets, Owner, guards refused" check_setup_results
  timed "Restart with one process: the OWNER_PASSWORD reminder" one_process_and_reminder
  timed "Cron Jobs: the keep-alive" keepalive_cron
  timed "health, GraphQL, through Apache and Passenger" api health "$base_url"
  timed "Owner sign-in, client address, X-Forwarded-For" check_client_address
  timed "two-factor, createProduct, low-stock event relayed and processed" check_event
  timed "a due scheduled job" check_scheduled_job
  timed "store setup, a customer's order paid online (Paystack stand-in)" check_paid_order
  measure_process
  timed "Passenger stops the process with a job in flight" check_stop_with_job_in_flight
  timed "after the stop: the next request starts a new process" api health "$base_url"
  timed "update: extract release 2 (a new migration), Restart" update_with_migration
  timed "failed update: extract release 3 (a broken migration), Restart" failed_update
  timed "recovery: restore the backup, extract release 2, Restart" recover_failed_update
  check_paid_order_kept "after the recovery"
  timed "rollback: extract release 1, Restart" rollback
  check_paid_order_kept "after the rollback"
  timed "appendix, with a shell: check-host.sh" run_check_host
  check_host_verdicts
  timed "appendix, with a shell: native modules on the host's glibc" check_native_modules
  passenger_lines | grep '"level":"error"' | grep -o '"message":"[^"]\{0,100\}' | sed 's/^"message":"/    /' \
    >"$out/error-lines.txt" || true
  log "  error lines in the Passenger log: $(wc -l <"$out/error-lines.txt") (expected: the first start's missing settings, \
signIn asking for the second factor, the broken migration)"
  tee -a "$report" <"$out/error-lines.txt"
}

node_version=$(sed -n "s/^  version: '\([0-9.]*\)',$/\1/p" scripts/release/cpanel-bundle.ts)
node_sha256=$(sed -n "s/^  sha256: '\([0-9a-f]*\)',$/\1/p" scripts/release/cpanel-bundle.ts)
[[ -n "$node_version" && -n "$node_sha256" ]] || fail "cannot read NODE_BUILD from scripts/release/cpanel-bundle.ts"

log "cPanel release drill $stamp: ${dbs[*]}"
log "Real: Apache, Passenger $passenger_version, Node $node_version, the database server, an unprivileged account, cron."
log "Emulated: CloudLinux (AlmaLinux 8), Setup Node.js App's application root and virtual host, cPanel's screens"
log "(File Manager, Setup Node.js App's Restart, Cron Jobs, MySQL Databases, phpMyAdmin's import) as docker exec;"
log "Paystack and Resend: the load test's stand-ins (ops/loadtest/stubs/)."
if [[ -z "$bundle" ]]; then
  timed "release: npm run release -- cpanel --allow-dirty" build_bundle
fi
[[ -f "$bundle" ]] || fail "no bundle at $bundle"
[[ "$(basename "$bundle")" =~ ^emma-backend-(.+)-cpanel\.zip$ ]] || fail "$bundle is not a cPanel bundle"
tag1=${BASH_REMATCH[1]}
name1="emma-backend-$tag1-cpanel"
bundle_mb=$(awk -v b="$(wc -c <"$bundle")" 'BEGIN { printf "%.1f", b / 1048576 }')
log "Bundle: $bundle ($bundle_mb MB), tag $tag1"

for pass in "${dbs[@]}"; do drill_pass "$pass"; done

log ""
log "Bundle size: $bundle_mb MB"
log "RESULT: PASS (report: $report, full output: $full_log)"
