#!/usr/bin/env bash
# cPanel release drill (P12-C.2): a cPanel bundle on a stand-in shared host, as a store owner would run it. The host is
# an AlmaLinux 8 container (CloudLinux's base) with Apache and Phusion Passenger from Phusion's own packages (cPanel
# runs Node.js apps through Passenger too), Node 24 where CloudLinux puts it, a Node.js Selector-style application root
# with its node_modules link, and an unprivileged account that runs everything: no Docker, no Redis. Next to it a fresh
# MySQL 8.4 or MariaDB 10.11 server with one database and a user holding ALL PRIVILEGES on it only, as cPanel's MySQL
# Databases gives. Per database: upload and unzip, check-host.sh, emma.sh init and deploy (migrations, guards, drift
# check, restart), the Owner, then through Apache and Passenger: health, a GraphQL query, the Owner's sign-in and the
# client address the app sees, an event relayed and processed by the same process, a due scheduled job, Passenger
# stopping the process with a job in flight, a restart, an update to a second bundle and a rollback. Prints a timed
# report and exits non-zero on any failure. Needs bash, Docker, node/npm and curl. Runbook: docs/runbooks/deploy-cpanel.md.
#
# Usage, from the repo root or a worktree:
#   bash scripts/release/cpanel-drill.sh [--db mysql84|mariadb1011|both] [--bundle <zip>] [--keep] [--cleanup]
#   --db <name>      the database server(s) to drill against (default both, one after the other)
#   --bundle <zip>   drill this bundle instead of building one (npm run release -- cpanel --allow-dirty)
#   --keep           leave the last pass's containers, network and images in place (remove them with --cleanup)
#   --cleanup        only remove what an earlier --keep run left behind
set -euo pipefail

dbs=(mysql84 mariadb1011)
bundle=""
keep=false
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
    --cleanup)
      cleanup_only=true
      shift
      ;;
    *)
      echo "Unknown option '$1'. Usage: cpanel-drill.sh [--db mysql84|mariadb1011|both] [--bundle <zip>] [--keep] [--cleanup]" >&2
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
image_prefix=emma-cpanel-drill-host
# Pinned like the bundle's own base and Node (scripts/release/cpanel-bundle.ts); Passenger from Phusion's signed yum
# repository, the version CloudLinux 9 ships at most a step behind.
alma_image=almalinux:8.10-20261114
passenger_version=6.3.1
app_root=/home/emma/emma-api
database=emma_p12c2_drill
db_user=emma_p12c2
stamp=$(date -u +%Y%m%dT%H%M%SZ)
report="$out/drill-$stamp.txt"
full_log="$out/drill-$stamp.log"

warn() { echo "warning: $*" >&2; }

remove_drill_resources() {
  local name
  for name in "$host" "$db"; do
    if docker container inspect "$name" >/dev/null 2>&1; then docker rm -f "$name" >/dev/null || warn "could not remove $name"; fi
  done
  if docker network inspect "$network" >/dev/null 2>&1; then docker network rm "$network" >/dev/null || warn "could not remove $network"; fi
  for name in mysql mariadb; do
    if docker image inspect "$image_prefix:$name" >/dev/null 2>&1; then
      docker image rm "$image_prefix:$name" >/dev/null || warn "could not remove $image_prefix:$name"
    fi
  done
  if [[ -f "$out/built-bundle" ]]; then rm -f -- "$(cat "$out/built-bundle")"; fi
  rm -rf -- "$out/secrets" "$out/built-bundle" "$out"/emma-backend-*-cpanel.zip
}

remove_pass_containers() {
  local name
  for name in "$host" "$db"; do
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
  if $keep; then
    echo "Kept: $host (docker exec -it -u emma $host bash), $db, network $network (remove: --cleanup)"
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
  log "$(printf '  %-58s %7s s' "$name" "$seconds")"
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
api() { DRILL_OWNER_EMAIL=$owner_email DRILL_OWNER_PASSWORD=$owner_password npx ts-node --transpile-only scripts/release/cpanel-drill-api.ts "$@"; }
wait_until() { # wait_until <seconds> <description> <command...>: the command runs again each second
  local seconds=$1 what=$2 deadline
  shift 2
  deadline=$((SECONDS + seconds))
  until "$@" >/dev/null 2>&1; do
    ((SECONDS < deadline)) || fail "timed out after $seconds s waiting for $what"
    sleep 1
  done
}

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
  # As cPanel's MySQL Databases does: a database with the server's defaults and a user with every privilege on it
  # only, here also with a connection limit as shared hosts set one.
  sql_root -e "CREATE DATABASE $database;
    CREATE USER '$db_user'@'%' IDENTIFIED BY '$db_password' WITH MAX_USER_CONNECTIONS 20;
    GRANT ALL PRIVILEGES ON $database.* TO '$db_user'@'%';"
  sql_root -e "SELECT VERSION(), @@log_bin, @@character_set_server, @@collation_server"
}

# No -o /dev/null: with MSYS_NO_PATHCONV a Windows curl would get that path as it is.
apache_answers() { curl -s --max-time 30 "http://127.0.0.1:$http_port/" >/dev/null; }

start_host() {
  docker run -d --name "$host" --network "$network" -p "127.0.0.1:$http_port:80" "$image_prefix:$client" >/dev/null
  wait_until 60 "Apache" apache_answers
  as_root "passenger -v | head -1; httpd -v | head -1; /opt/alt/alt-nodejs24/root/usr/bin/node -v"
}

start_resend_stub() {
  as_root "cat >/root/resend-stub.js" <<'JS'
// Stands in for Resend's API (RESEND_BASE_URL): answers each email after the delay set with POST /control, and lists
// what it got (recipient, subject, times, never the body) at GET /log.
const http = require('node:http');
let delayMs = 0;
const received = [];
http
  .createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      if (req.method === 'POST' && req.url === '/control') {
        delayMs = Number(JSON.parse(body).delayMs) || 0;
        return res.end('{}');
      }
      if (req.method === 'GET' && req.url === '/log') return res.end(JSON.stringify(received));
      if (req.method !== 'POST' || req.url !== '/emails') return res.writeHead(404).end('{}');
      const email = JSON.parse(body);
      const entry = { to: email.to, subject: email.subject, receivedAt: Date.now(), delayMs, respondedAt: null };
      received.push(entry);
      setTimeout(() => {
        entry.respondedAt = Date.now();
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ id: `drill-${received.length}` }));
      }, delayMs);
    });
  })
  .listen(8025, '127.0.0.1');
JS
  docker exec -d "$host" /opt/alt/alt-nodejs24/root/usr/bin/node /root/resend-stub.js
  wait_until 20 "the Resend stand-in" stub_log
}

stub_log() { as_root "curl -sf http://127.0.0.1:8025/log"; }
stub_count() { stub_log | node -p "JSON.parse(require('fs').readFileSync(0, 'utf8')).length"; }
emails_beyond() { (($(stub_count) > $1)); }
job_status_is() { [[ "$(sql "SELECT status FROM BackgroundJob WHERE queue = '$1' AND id = '$2'")" == "$3" ]]; }
tick_ran() { [[ "$(sql "SELECT lastRunAt = '$1' FROM JobSchedule WHERE name = 'imports.purge'")" == 1 ]]; }
tick_job_completed() {
  (($(sql "SELECT COUNT(*) FROM BackgroundJob WHERE queue = 'maintenance' AND name = 'imports.purge' AND status = 'COMPLETED'") >= 1))
}
stub_delay() { as_root "curl -s -X POST -d '{\"delayMs\": $1}' http://127.0.0.1:8025/control" >/dev/null; }

upload() { docker cp "$1" "$host:/tmp/$(basename "$1")"; }

unzip_release() { # unzip_release <zip in the host's /tmp>: as a store owner does with File Manager, then the Terminal
  local file=$1
  as_root "install -d -o emma -g emma $app_root/releases && install -o emma -g emma -m 644 /tmp/$file $app_root/releases/ \
    && rm /tmp/$file"
  as_emma "cd $app_root/releases && unzip -q $file && rm $file && ls -A ${file%.zip} | tr '\n' ' ' && echo \
    && du -sh ${file%.zip} && find ${file%.zip} -type f | wc -l"
}

run_check_host() {
  printf '%s\n' "$db" 3306 "$database" "$db_user" "$db_password" |
    as_emma "bash $app_root/releases/$name1/check-host.sh" | tee "$out/check-host.txt"
}

check_host_verdicts() {
  grep -q 'OK    Node 24 is offered' "$out/check-host.txt" || fail "check-host.sh did not find Node 24"
  grep -q 'OK    WebAssembly memory can be reserved' "$out/check-host.txt" || fail "check-host.sh: WebAssembly"
  grep -q 'is supported' "$out/check-host.txt" || fail "check-host.sh did not accept the database version"
  grep -q 'Connections for this user *20' "$out/check-host.txt" || fail "check-host.sh missed the user's connection limit"
  if grep -q "$db_password" "$out/check-host.txt"; then fail "check-host.sh printed the database password"; fi
  log "  check-host.sh: $(grep -c '^  OK' "$out/check-host.txt") OK, $(grep -c '^  WARN' "$out/check-host.txt") WARN, \
no FAIL; triggers: $(grep -o -m1 'the guard triggers can likely be installed\|will refuse the guard triggers\|no TRIGGER privilege' "$out/check-host.txt")"
}

write_env() {
  local encoded url
  encoded=$(node -p "encodeURIComponent(process.argv[1])" "$db_password")
  url="mysql://$db_user:$encoded@$db:3306/$database?connectionLimit=5"
  [[ "$client" == mariadb ]] || url="$url&allowPublicKeyRetrieval=true"
  as_emma "bash $app_root/releases/$name1/emma.sh init http://127.0.0.1"
  as_emma "cd $app_root && sed -i \
    -e 's#^DATABASE_URL=\$#DATABASE_URL=${url//&/\\&}#' \
    -e 's#^FRONTEND_URL=\$#FRONTEND_URL=https://shop.drill.example.com#' \
    -e 's#^ALLOWED_ORIGINS=\$#ALLOWED_ORIGINS=https://shop.drill.example.com#' \
    -e 's#^RESEND_API_KEY=\$#RESEND_API_KEY=re_drill_$(random_hex 12)#' \
    -e 's#^RESEND_FROM_EMAIL=\$#RESEND_FROM_EMAIL=shop@drill.example.com#' \
    -e 's#^CLOUDINARY_CLOUD_NAME=\$#CLOUDINARY_CLOUD_NAME=drill-cloud#' \
    -e 's#^CLOUDINARY_API_KEY=\$#CLOUDINARY_API_KEY=drill-cloudinary-key#' \
    -e 's#^CLOUDINARY_API_SECRET=\$#CLOUDINARY_API_SECRET=$(random_hex 16)#' \
    -e 's#^GOOGLE_CLIENT_ID=\$#GOOGLE_CLIENT_ID=drill-google-client#' \
    -e 's#^GOOGLE_CLIENT_SECRET=\$#GOOGLE_CLIENT_SECRET=$(random_hex 16)#' \
    -e 's#^FACEBOOK_APP_ID=\$#FACEBOOK_APP_ID=drill-facebook-app#' \
    -e 's#^FACEBOOK_APP_SECRET=\$#FACEBOOK_APP_SECRET=$(random_hex 16)#' .env \
    && printf 'RESEND_BASE_URL=http://127.0.0.1:8025\n' >>.env && stat -c '%a %U' .env"
}

# emma.sh writes its warnings (refused guards, drift) to stderr.
deploy() { as_emma "${1:-$app_root/emma.sh} deploy ${2:-} 2>&1" | tee "$out/deploy.txt"; }

check_first_deploy() {
  grep -q 'No drift from prisma/mysql/schema.prisma' "$out/deploy.txt" || fail "the drift check found differences"
  local guards
  guards=$(grep -o -m1 'Installed the [0-9]* guard triggers\|the host refuses triggers' "$out/deploy.txt")
  [[ -n "$guards" ]] || fail "the deploy did not say whether the guards are installed"
  [[ "$(as_emma "readlink $app_root/current")" == "releases/$name1" ]] || fail "current does not link to $name1"
  as_emma "grep -q 'Written by emma.sh' $app_root/app.js && ls $app_root/app.js.before-emma-*" >/dev/null ||
    fail "the selector's sample app.js was not replaced and kept aside"
  [[ "$(as_emma "readlink $app_root/node_modules")" == /home/emma/nodevenv/emma-api/24/lib/node_modules ]] ||
    fail "the deploy touched the selector's node_modules link"
  log "  deploy: $guards; drift none; current -> $name1; app.js replaced (sample kept); selector's node_modules link untouched"
}

create_owner() {
  printf '%s\n' "$owner_email" "Drill Owner" "$owner_password" "$owner_password" |
    as_emma "$app_root/emma.sh owner" | tee "$out/owner.txt"
  grep -q 'Owner created' "$out/owner.txt"
}

# Passenger's loader names the process "Passenger NodeApp: <application root>".
app_pids() { as_root "ps -u emma -o pid=,args= | awk '/Passenger NodeApp/ {print \$1}'"; }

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
  log "  sign-in: the Owner's sign-in audited with the client address Apache saw ($apache_ip), X-Forwarded-For ignored"
}

check_event() {
  local event alert job pids
  api low-stock "$base_url"
  event=$(sql "SELECT id FROM OutboxEvent WHERE type = 'inventory.low_stock.v1' ORDER BY createdAt DESC LIMIT 1")
  [[ -n "$event" ]] || fail "createProduct recorded no inventory.low_stock.v1"
  wait_until 60 "the low-stock event's job" job_status_is notifications "$event" COMPLETED
  alert=$(sql "SELECT status FROM LowStockAlert WHERE eventId = '$event'")
  job=$(sql "SELECT CONCAT(attemptsMade, ' attempt(s)') FROM BackgroundJob WHERE queue = 'notifications' AND id = '$event'")
  pids=$(app_pids | wc -l)
  [[ "$alert" == PENDING ]] || fail "no pending low-stock alert for event $event"
  [[ "$(sql "SELECT publishedAt IS NOT NULL FROM OutboxEvent WHERE id = '$event'")" == 1 ]] || fail "event not published"
  ((pids == 1)) || fail "expected one application process, found $pids"
  log "  event: inventory.low_stock.v1 relayed and its job completed ($job) by the one app process; alert PENDING"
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

check_restart() {
  local before after
  before=$(app_pids)
  as_emma "$app_root/emma.sh restart"
  after=$(app_pids)
  [[ -n "$after" && "$after" != "$before" ]] || fail "emma.sh restart left the same process ($before)"
  log "  restart: emma.sh restart (tmp/restart.txt) replaced process $before with $after"
}

# Passenger stops a process (idle, restart, detach) by closing its stdin once no request is open, then kills it 60 s
# later (PROCESS_SHUTDOWN_TIMEOUT). The app must let the job in flight finish, then exit (P12-C.1).
exit_received_ms() { # the time process $1 logged Passenger's stop, in ms
  as_root "grep -F 'App $1 output' /var/log/passenger.log | grep -F 'Passenger exit received' | tail -1" |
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
  as_root "grep -F 'App $pid output' /var/log/passenger.log | grep -F '\"jobId\":\"$job\"' | grep -qF 'Email sent'" ||
    fail "process $pid did not log the email of job $job as sent"
  [[ -z "$(sql "SELECT status FROM BackgroundJob WHERE queue = 'notifications' AND id = '$job' AND status <> 'COMPLETED'")" ]] ||
    fail "job $job did not complete"
  (($(stub_count) == sent + 1)) || fail "the email went out more than once"
  log "  Passenger stop: stdin closed with an email job in flight; the job finished $(((respond_ms - exit_ms) / 1000)) s later, then the process exited after $((gone_ms - respond_ms)) ms (Passenger kills at 60 s)"
}

make_second_bundle() {
  tag2="$(date -u +%Y%m%d-%H%M)-drill2"
  name2="emma-backend-$tag2-cpanel"
  as_root "rm -rf /tmp/b2 && mkdir /tmp/b2 && cd /tmp/b2 && unzip -q /tmp/b1.zip && mv $name1 $name2 \
    && sed -i 's/$tag1/$tag2/g' $name2/RELEASE.json && zip -q -r -y -X /tmp/$name2.zip $name2 && rm -rf /tmp/b2"
}

check_current() { # check_current <bundle name> <what>
  [[ "$(as_emma "readlink $app_root/current")" == "releases/$1" ]] || fail "$2: current does not link to $1"
  [[ "$(as_emma "cut -d' ' -f1 $app_root/tmp/release-started")" == "$1" ]] || fail "$2: the running process is not $1"
  api health "$base_url" >/dev/null || fail "$2: unhealthy"
  log "  $2: current and the running process are $1; health and GraphQL answer"
}

measure_process() {
  local pid
  pid=$(app_pids)
  pid=${pid%%$'\n'*}
  as_root "ps -o rss=,nlwp= -p $pid" | awk '{printf "  process: %.0f MB resident, %d threads (UV_THREADPOOL_SIZE=4)\n", $1 / 1024, $2}' |
    tee -a "$report"
}

check_native_modules() {
  as_emma "cd $app_root/current && /opt/alt/alt-nodejs24/root/usr/bin/node -e \"
    require('bcrypt').compareSync('x', require('bcrypt').hashSync('x', 4)) || process.exit(1);
    require('sharp')({ create: { width: 2, height: 2, channels: 3, background: '#fff' } }).png().toBuffer()
      .then((png) => console.log('bcrypt and sharp load; sharp wrote a', png.length, 'byte PNG'));\""
}

drill_pass() { # drill_pass <mysql84|mariadb1011>
  local pass=$1
  client=mariadb
  [[ "$pass" == mysql84 ]] && client=mysql
  db_client=$client
  root_password=$(random_hex 16)
  db_password="Drill-$(random_hex 8)@p%s"
  owner_email="owner-$(random_hex 4)@drill.example.com"
  owner_password="Drill-$(random_hex 8)-Aa1#"
  http_port=$(free_port)
  base_url="http://127.0.0.1:$http_port"
  mkdir -p "$out/secrets"
  printf 'root %s\nstore %s\nowner %s %s\n' "$root_password" "$db_password" "$owner_email" "$owner_password" \
    >"$out/secrets/$pass.txt"
  log ""
  log "Pass $pass: $db (users root and $db_user), $host (Apache + Passenger $passenger_version on :$http_port)"

  remove_pass_containers
  docker network inspect "$network" >/dev/null 2>&1 || docker network create "$network" >/dev/null
  timed "host image: AlmaLinux 8, Apache, Passenger, Node 24, $client client" build_host_image "$client"
  timed "database: $pass, a database and a user with ALL on it" start_database "$pass"
  timed "host: start Apache and Passenger" start_host
  timed "Resend stand-in on the host" start_resend_stub
  timed "upload the zip" upload "$bundle"
  as_root "cp /tmp/$(basename "$bundle") /tmp/b1.zip"
  timed "move it into releases/ and unzip it (as the account)" unzip_release "$(basename "$bundle")"
  timed "check-host.sh (database answers on stdin)" run_check_host
  check_host_verdicts
  timed "emma.sh init, then fill in .env" write_env
  timed "emma.sh deploy (first: migrations, guards, drift, restart)" deploy "bash $app_root/releases/$name1/emma.sh"
  check_first_deploy
  timed "emma.sh owner" create_owner
  timed "health, GraphQL, through Apache and Passenger" api health "$base_url"
  timed "native modules on the host's glibc" check_native_modules
  timed "Owner sign-in, client address, X-Forwarded-For" check_client_address
  timed "two-factor, createProduct, low-stock event relayed and processed" check_event
  timed "a due scheduled job" check_scheduled_job
  measure_process
  timed "emma.sh restart" check_restart
  timed "Passenger stops the process with a job in flight" check_stop_with_job_in_flight
  timed "after the stop: the next request starts a new process" api health "$base_url"
  timed "release 2: the same bundle as a second tag" make_second_bundle
  timed "unzip release 2 in releases/" unzip_release "$name2.zip"
  timed "emma.sh deploy (update to release 2, with a backup)" deploy "" "releases/$name2"
  grep -q "backups/emma-.*-predeploy-$tag2.sql.gz" "$out/deploy.txt" || fail "the update took no predeploy backup"
  log "  the update took $(grep -o -m1 "emma-[^ ]*-predeploy-$tag2.sql.gz" "$out/deploy.txt") first"
  check_current "$name2" "after the update"
  timed "emma.sh rollback --yes" as_emma "$app_root/emma.sh rollback --yes"
  check_current "$name1" "after the rollback"
  timed "emma.sh backup" as_emma "$app_root/emma.sh backup"
  as_emma "$app_root/emma.sh status" | sed 's/^/  /' | tee -a "$report"
  as_root "grep -ciE '\"level\":\"error\"' /var/log/passenger.log || true" |
    awk '{printf "  error lines in the Passenger log: %s\n", $1}' | tee -a "$report"
}

node_version=$(sed -n "s/^  version: '\([0-9.]*\)',$/\1/p" scripts/release/cpanel-bundle.ts)
node_sha256=$(sed -n "s/^  sha256: '\([0-9a-f]*\)',$/\1/p" scripts/release/cpanel-bundle.ts)
[[ -n "$node_version" && -n "$node_sha256" ]] || fail "cannot read NODE_BUILD from scripts/release/cpanel-bundle.ts"

log "cPanel release drill $stamp: ${dbs[*]}"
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
