#!/usr/bin/env bash
# Checks a cPanel host before the first Emma Commerce deploy (ADR-0019 rule 7), for hosts with a shell (SSH or cPanel's
# Terminal); nothing depends on it, since the application checks its database itself at every start (P12-C.4):
#   bash check-host.sh [--no-database]
# Read-only. It reads versions, limits and settings, asks the database for its version, settings and this user's own
# grants, and creates nothing there. The database password is read without echo, never printed, and reaches the mysql
# client through a temporary option file only this user can read, removed when the script ends.
# Runbook: docs/runbooks/deploy-cpanel.md in the backend repository.
set -uo pipefail
umask 077

readonly node_major=24
readonly mysql_min=8.0
readonly mariadb_min=10.6
readonly packet_min=$((16 * 1024 * 1024))
# Threads of one application process with the env template's UV_THREADPOOL_SIZE=4: 11 in the release drill (the main
# thread, V8's helpers, libuv's 4 and Node's own), so a little headroom.
readonly threads_per_process=12

with_database=yes
case "${1:-}" in
  --no-database) with_database=no ;;
  "") ;;
  *)
    echo "Usage: bash check-host.sh [--no-database]" >&2
    exit 1
    ;;
esac

verdicts=()
ok() { verdicts+=("OK    $*"); }
warn() { verdicts+=("WARN  $*"); }
fail() { verdicts+=("FAIL  $*"); }
section() { printf '\n== %s\n' "$*"; }
show() { printf '  %-28s %s\n' "$1" "$2"; }

workdir=$(mktemp -d)
trap 'rm -rf "$workdir"' EXIT

version_at_least() { [[ "$(printf '%s\n' "$2" "$1" | sort -V | head -1)" == "$2" ]]; }

section "System"
os_id=unknown
os_major=0
if [[ -r /etc/os-release ]]; then
  # shellcheck disable=SC1091 # the host's own file
  os_id=$(. /etc/os-release && echo "${ID:-unknown}")
  # shellcheck disable=SC1091
  os_major=$(. /etc/os-release && echo "${VERSION_ID%%.*}")
  # shellcheck disable=SC1091
  show "Operating system" "$(. /etc/os-release && echo "${PRETTY_NAME:-$ID}")"
fi
glibc=$(getconf GNU_LIBC_VERSION 2>/dev/null | awk '{print $2}')
show "glibc" "${glibc:-unknown}"
openssl_version=$(openssl version 2>/dev/null | awk '{print $2}')
show "OpenSSL" "${openssl_version:-not found}"
cpus=$(nproc 2>/dev/null || echo "?")
show "CPUs visible" "$cpus"
show "Memory (MemTotal)" "$(awk '/^MemTotal/ {printf "%.1f GB", $2 / 1048576}' /proc/meminfo 2>/dev/null)"
show "ulimit -v (virtual memory)" "$(ulimit -v)"
show "ulimit -u (processes)" "$(ulimit -u)"
show "ulimit -n (open files)" "$(ulimit -n)"
if [[ -d /proc/lve || "$(uname -r)" == *lve* || "$os_id" == cloudlinux ]]; then
  show "CloudLinux" "yes (LVE limits apply: see Limits)"
fi
if [[ -z "$glibc" ]]; then
  warn "glibc version unknown: the bundle needs 2.28 or later (CloudLinux or AlmaLinux 8 and later)"
elif version_at_least "$glibc" 2.28; then
  ok "glibc $glibc: the bundle's native modules (bcrypt, sharp) run here"
else
  fail "glibc $glibc: the bundle and Node 24 need glibc 2.28 or later (CloudLinux or AlmaLinux 8 and later)"
fi
case "$os_major" in
  8) ok "an EL8 system: build with npm run release -- cpanel (AlmaLinux 8, the default)" ;;
  9 | 10) ok "an EL$os_major system: the default bundle (AlmaLinux 8) runs here; --alma 9 builds on EL9 instead" ;;
  *) warn "not an EL8/EL9 system ($os_id $os_major): the bundle is built and drilled on AlmaLinux 8" ;;
esac

section "Node.js"
best_node=""
any_node=""
for candidate in "$(command -v node 2>/dev/null)" /opt/alt/alt-nodejs*/root/usr/bin/node /opt/cpanel/ea-nodejs*/bin/node; do
  [[ -n "$candidate" && -x "$candidate" ]] || continue
  version=$("$candidate" -p 'process.versions.node' 2>/dev/null) || continue
  show "$candidate" "v$version"
  any_node=$candidate
  if [[ -z "$best_node" && "${version%%.*}" -eq $node_major ]]; then best_node=$candidate; fi
done
if [[ -n "$best_node" ]]; then
  ok "Node $node_major is offered ($best_node): pick it in Setup Node.js App"
elif [[ -n "$any_node" ]]; then
  fail "no Node $node_major here: the bundle is built and tested for Node $node_major (ADR-0019). Ask the host for it \
(CloudLinux: alt-nodejs$node_major; cPanel: ea-nodejs$node_major), or use another host"
else
  fail "no Node.js found: ask the host to enable Setup Node.js App with Node $node_major"
fi
wasm_node=${best_node:-$any_node}
if [[ -n "$wasm_node" ]]; then
  # Prisma's query compiler is WebAssembly. V8 reserves about 10 GB of address space per WebAssembly memory, which a
  # virtual memory limit (ulimit -v, an LVE limit) can refuse.
  if "$wasm_node" -e 'new WebAssembly.Memory({ initial: 1 })' 2>/dev/null; then
    ok "WebAssembly memory can be reserved (Prisma's query compiler runs)"
  elif "$wasm_node" --disable-wasm-trap-handler -e 'new WebAssembly.Memory({ initial: 1 })' 2>/dev/null; then
    warn "the virtual memory limit refuses WebAssembly's reservation: add NODE_OPTIONS=--disable-wasm-trap-handler \
to the application's environment variables in Setup Node.js App (not .env: Node reads it before the app starts)"
  else
    fail "WebAssembly memory cannot be allocated here even with --disable-wasm-trap-handler: the app cannot run"
  fi
fi

section "Limits (cPanel)"
json_field_lines() { # prints "description: usage / maximum" for each item of a uapi JSON answer read from stdin
  [[ -n "$any_node" ]] || return 1
  # shellcheck disable=SC2016 # JavaScript, not shell
  "$any_node" -e '
    let text = "";
    process.stdin.on("data", (chunk) => (text += chunk)).on("end", () => {
      const data = JSON.parse(text).result?.data;
      for (const item of Array.isArray(data) ? data : [data]) {
        if (!item) continue;
        if (item.description !== undefined) {
          console.log(`${item.description}: ${item.usage ?? "?"} / ${item.maximum ?? "no limit"}`);
        } else {
          for (const [key, value] of Object.entries(item)) if (/limit|used/.test(key)) console.log(`${key}: ${value}`);
        }
      }
    });'
}
if command -v uapi >/dev/null; then
  uapi --output=json ResourceUsage get_usages 2>/dev/null | json_field_lines | sed 's/^/  /' ||
    echo "  (ResourceUsage not available: cPanel → Resource Usage shows the limits)"
  uapi --output=json Quota get_quota_info 2>/dev/null | json_field_lines | sed 's/^/  /' ||
    echo "  (Quota not available: cPanel's home page shows disk and inode use)"
else
  echo "  uapi not found: cPanel → Resource Usage shows CPU, memory, process and I/O limits"
fi
echo "  One application process uses about $threads_per_process threads (UV_THREADPOOL_SIZE=4) and 320 MB of memory;"
echo "  Passenger may start more than one under load. A release unpacked takes about the size and files RELEASE.json lists."
if [[ "$(ulimit -u)" != unlimited && "$(ulimit -u)" -lt $((threads_per_process * 3)) ]]; then
  warn "ulimit -u is $(ulimit -u): fewer threads than three application processes need"
fi

section "Tools"
for tool in unzip mysqldump mysql curl gzip crontab; do
  if command -v "$tool" >/dev/null; then show "$tool" "$(command -v "$tool")"; else show "$tool" "missing"; fi
done
command -v unzip >/dev/null || warn "no unzip: extract the bundle with cPanel's File Manager instead"
command -v mysqldump >/dev/null || warn "no mysqldump: the application cannot back up the database before an update"
command -v curl >/dev/null || warn "no curl: the keep-alive cron job needs it (or wget)"

section "Cron (keep-alive)"
if command -v crontab >/dev/null; then
  if crontab -l >/dev/null 2>&1; then
    show "Your cron jobs" "$(crontab -l 2>/dev/null | grep -cv '^\s*\(#\|$\)') (contents not shown)"
  else
    show "Your cron jobs" "none yet"
  fi
  ok "crontab is available: add the keep-alive in cPanel → Cron Jobs (every 5 minutes)"
else
  warn "no crontab command: check cPanel → Cron Jobs exists on this plan"
fi
echo "  The shortest interval a host allows is its own policy (some allow 1 minute, some 15): see its documentation."
echo "  With a longer interval Passenger may stop the idle app between runs; jobs then wait for the next request."

section "Outbound HTTPS"
if command -v curl >/dev/null; then
  for url in https://api.paystack.co https://api.resend.com https://api.cloudinary.com https://smsc.hubtel.com; do
    code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "$url" 2>/dev/null) || code=""
    if [[ "$code" =~ ^[1-5][0-9][0-9]$ ]]; then show "$url" "reachable (HTTP $code)"; else
      show "$url" "unreachable"
      warn "$url is unreachable from this host: payments, email, images or SMS through it would fail"
    fi
  done
else
  echo "  curl missing: not checked"
fi

check_database() {
  section "Database"
  if ! command -v mysql >/dev/null; then
    warn "no mysql client: run the checks of the runbook's host check in phpMyAdmin instead"
    return
  fi
  local host port database user password options base answer version comment log_bin trust packet max_connections
  local user_max per_user grants flavour minimum effective tcp_ok socket suggestion=5 wait_timeout charset collation
  local lower ft
  read -rp "  Database host [localhost]: " host
  host=${host:-localhost}
  read -rp "  Port [3306]: " port
  port=${port:-3306}
  read -rp "  Database name (cpaneluser_name): " database
  read -rp "  Database user: " user
  read -rsp "  Password (not shown): " password
  echo
  [[ -n "$database" && -n "$user" ]] || {
    warn "no database or user given: database not checked"
    return
  }
  options=$workdir/client.cnf
  quote() { local value=${1//\\/\\\\}; printf '"%s"' "${value//\"/\\\"}"; }
  {
    echo '[client]'
    echo "user=$(quote "$user")"
    echo "password=$(quote "$password")"
    echo "host=$(quote "$host")"
    echo "port=$port"
  } >"$options"
  unset password
  base=(mysql --defaults-extra-file="$options" -N -B "$database")
  if ! answer=$("${base[@]}" -e "SELECT VERSION(), @@version_comment, @@log_bin, @@log_bin_trust_function_creators, \
@@max_allowed_packet, @@max_connections, @@max_user_connections, @@wait_timeout, @@character_set_server, \
@@collation_server, @@lower_case_table_names, @@innodb_ft_min_token_size, @@socket" 2>&1); then
    fail "cannot connect to $database as $user on $host:$port: ${answer##*ERROR}"
    return
  fi
  IFS=$'\t' read -r version comment log_bin trust packet max_connections user_max wait_timeout charset collation lower ft socket \
    <<<"$answer"
  show "Server" "$version ($comment)"
  show "Binary log" "$log_bin (log_bin_trust_function_creators $trust)"
  show "max_allowed_packet" "$((packet / 1024 / 1024)) MB"
  show "max_connections" "$max_connections (per user: global $user_max)"
  show "wait_timeout" "$wait_timeout s"
  show "Server charset" "$charset / $collation (the migrations set the database to utf8mb4)"
  show "lower_case_table_names" "$lower"
  show "innodb_ft_min_token_size" "$ft (search: shorter words fall back to name matching)"

  if [[ "$version$comment" == *[Mm]aria[Dd][Bb]* ]]; then flavour=MariaDB minimum=$mariadb_min; else
    flavour=MySQL minimum=$mysql_min
  fi
  if version_at_least "${version%%-*}" "$minimum"; then
    ok "$flavour ${version%%-*} is supported ($flavour $minimum or later; drilled on MySQL 8.4 and MariaDB 10.11)"
  else
    fail "$flavour ${version%%-*} is too old: the app needs MySQL 8.0 or MariaDB 10.6 or later (ADR-0018 §9)"
  fi
  if ((packet >= packet_min)); then ok "max_allowed_packet $((packet / 1024 / 1024)) MB holds an import upload (10 MB)"; else
    warn "max_allowed_packet is $((packet / 1024 / 1024)) MB: product imports above about that size will be refused"
  fi
  [[ "$lower" == 0 ]] || warn "lower_case_table_names is $lower: the app is drilled with 0 (case-sensitive table names)"

  grants=$("${base[@]}" -e 'SHOW GRANTS' 2>/dev/null)
  # MySQL lists a per-user connection limit with the account (whose password hash is never printed), MariaDB with
  # the grants.
  per_user=$( (
    "${base[@]}" -e 'SHOW CREATE USER CURRENT_USER()' 2>/dev/null
    echo "$grants"
  ) | grep -a -o 'MAX_USER_CONNECTIONS [0-9]*' | awk '$2 > 0 {print $2; exit}')
  effective=${per_user:-$user_max}
  ((effective > 0)) || effective=$max_connections
  show "Connections for this user" "$effective${per_user:+ (its own limit)}"
  # Every Passenger process keeps its own pool; setup and the migrations need a connection or two more.
  ((effective >= 20)) || suggestion=$(((effective - 2) / 3))
  ((suggestion >= 2)) || suggestion=2
  ok "DATABASE_URL: mysql://$user:<password>@$host:$port/$database?connectionLimit=$suggestion\
$([[ $flavour == MySQL ]] && echo '&allowPublicKeyRetrieval=true')"
  if ((effective < 12)); then
    warn "only $effective connections for this user: keep Passenger to one or two processes (ask the host)"
  fi

  local trigger_grant=no super=no
  # shellcheck disable=SC2016 # backquotes quote names in MySQL's grants
  grep -Eiq 'GRANT (ALL PRIVILEGES|.*\bTRIGGER\b).* ON (`[^`]*`|\*)\.\*' <<<"$grants" && trigger_grant=yes
  grep -Eiq 'GRANT (ALL PRIVILEGES|.*\bSUPER\b).* ON \*\.\*' <<<"$grants" && super=yes
  if [[ $trigger_grant == no ]]; then
    warn "no TRIGGER privilege: the guard triggers will not install; the application still checks every rule \
(ADR-0018 §6). Give the user ALL PRIVILEGES on the database in cPanel → MySQL Databases to allow them"
  elif [[ "$log_bin" == 1 && "$trust" == 0 && $super == no ]]; then
    warn "binary logging is on without log_bin_trust_function_creators: the host will refuse the guard triggers \
(error 1419); the application still checks every rule. The host can set log_bin_trust_function_creators=1"
  else
    ok "the guard triggers can likely be installed (TRIGGER privilege$([[ $log_bin == 1 ]] && echo ', binary log trusted'))"
  fi

  # The app connects over TCP unless DATABASE_URL names a socket; the mysql client uses the socket for localhost.
  tcp_ok=no
  "${base[@]}" --protocol=TCP -e 'SELECT 1' >/dev/null 2>&1 && tcp_ok=yes
  if [[ $tcp_ok == yes ]]; then ok "TCP connections to $host:$port work (the app's driver uses TCP)"; else
    warn "TCP to $host:$port is refused: add &socketPath=$socket to DATABASE_URL"
  fi
}

if [[ $with_database == yes ]]; then
  check_database
else
  printf '\n== Database\n  skipped (--no-database)\n'
fi

section "Summary"
for verdict in "${verdicts[@]}"; do echo "  $verdict"; done
if printf '%s\n' "${verdicts[@]}" | grep -q '^FAIL'; then
  echo "  Fix every FAIL before deploying (docs/runbooks/deploy-cpanel.md, host check)."
  exit 1
fi
