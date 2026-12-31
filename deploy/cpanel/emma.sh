#!/usr/bin/env bash
# Runs one Emma Commerce store on cPanel shared hosting (Passenger, MySQL or MariaDB, no Redis) from its Node.js
# application root. Runbook: docs/runbooks/deploy-cpanel.md in the backend repository.
#
# The application root holds .env, the releases (unpacked bundles) in releases/, a link current -> releases/<bundle>
# and app.js, Passenger's startup file, which starts current/app.js. A release keeps its own node_modules, so the
# node_modules link CloudLinux's Node.js Selector puts in the application root is never touched.
set -euo pipefail
# Without inherit_errexit a failing command inside $(...) goes unnoticed and the function prints a half result.
shopt -s inherit_errexit nullglob
umask 077

usage() {
  cat <<'EOF'
Usage: emma.sh <command>
  init [<API URL>]      write .env from env.template with generated secrets (never replaces an existing .env)
  deploy [<bundle dir>] make an unpacked release in releases/ current: check .env, back up the database, migrate,
                        install the guard triggers, check for drift, switch, restart (no argument: the current
                        release again)
  restart               check .env, then restart the application (after editing .env)
  rollback [--yes]      go back to the previous release (database migrations are not undone)
  owner                 create the store's first Owner
  guards                install the database guard triggers again (after the host allows triggers)
  backup                dump the database into backups/ now
  status                releases, the running release, backups and health
EOF
}

readonly state_file=release.state
readonly wait_seconds=180
readonly bundle_files=(RELEASE.json app.js emma.sh check-host.sh env.template package.json prisma.mysql.config.ts
  dist/main.js dist/owner-bootstrap/bootstrap-owner.js dist/prisma/mysql/install-guards.js
  dist/prisma/mysql/drift-check.js prisma/mysql/schema.prisma prisma/mysql/guards.sql
  node_modules/prisma/build/index.js)
# The secrets init generates; scripts/release/cpanel-bundle.ts lists the same ones (a unit test compares them).
readonly generated_secrets=(JWT_SECRET JWT_REFRESH_SECRET JWT_RESET_SECRET MFA_ENCRYPTION_KEY PAYMENT_CONFIG_ENCRYPTION_KEY)
readonly loader_marker='Written by emma.sh'
readonly tag_pattern='^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$'
readonly url_pattern='^https?://[A-Za-z0-9.-]+(:[0-9]+)?$'
readonly guards_refused=3
readonly drift_found=2

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
# The emma.sh inside an unpacked bundle (<root>/releases/<bundle>/) works on the application root two levels up.
if [[ "$(basename "$(dirname "$script_dir")")" == releases ]]; then
  home=$(dirname "$(dirname "$script_dir")")
else
  home=$script_dir
fi
cd "$home"

die() {
  echo "emma.sh: $*" >&2
  exit 1
}
warn() { echo "emma.sh: warning: $*" >&2; }
step() { echo "==> $(date -u +%H:%M:%S) $*"; }

state_value() { if [[ -f $state_file ]]; then sed -n "s/^$1=//p" "$state_file"; fi; }
current_tag() { state_value EMMA_TAG; }
previous_tag() { state_value EMMA_PREVIOUS_TAG; }
save_state() {
  printf 'EMMA_TAG=%s\nEMMA_PREVIOUS_TAG=%s\n' "$1" "$2" >"$state_file.new"
  mv -f "$state_file.new" "$state_file"
}

release_value() { sed -n "s/^ *\"$2\": \"\([^\"]*\)\",\{0,1\}\$/\1/p" "$1/RELEASE.json"; }
env_value() { if [[ -f .env ]]; then sed -n "s/^$1=\(.*\)\$/\1/p" .env | tail -1; fi; }

bundle_of() {
  local dir
  for dir in "$home"/releases/*/; do
    dir=${dir%/}
    if [[ -f "$dir/RELEASE.json" && "$(release_value "$dir" tag)" == "$1" ]]; then
      echo "$dir"
      return 0
    fi
  done
  return 1
}

take_lock() {
  exec 9>.emma.lock
  flock -n 9 || die "another emma.sh command is running in $home"
}

# Shared hosts serve public_html: a store there would serve .env and its keys to anyone.
check_home() {
  case "$home/" in
    "$HOME"/public_html/* | "$HOME"/www/* | */public_html/*)
      die "$home is inside the web root: use an application root outside public_html (e.g. ~/emma-api)"
      ;;
  esac
}

# Node 24 (ADR-0019): EMMA_NODE, the node on PATH (an activated Node.js Selector environment), then the versions
# CloudLinux (/opt/alt) and cPanel (/opt/cpanel) install.
find_node() {
  local candidate version
  for candidate in "${EMMA_NODE:-}" "$(command -v node || true)" /opt/alt/alt-nodejs*/root/usr/bin/node \
    /opt/cpanel/ea-nodejs*/bin/node; do
    [[ -n "$candidate" && -x "$candidate" ]] || continue
    version=$("$candidate" -p 'process.versions.node' 2>/dev/null) || continue
    if ((${version%%.*} >= 24)); then
      echo "$candidate"
      return 0
    fi
  done
  return 1
}

need_node() {
  node_bin=$(find_node) ||
    die "no Node.js 24 found: pick Node 24 for the application in Setup Node.js App, then run emma.sh again with the \
environment it shows activated (source ~/nodevenv/.../bin/activate), or set EMMA_NODE to a Node 24 binary"
}

# Runs node in a release directory, whose .env links to the one in the application root.
node_in() {
  local dir=$1
  shift
  (cd "$dir" && CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1 "$node_bin" "$@")
}

check_env() { # check_env <release dir>: the release's own startup validation, plus what cPanel needs
  [[ -f .env ]] || die "$home/.env is missing: emma.sh init writes it"
  if [[ "$(stat -c %a .env)" != 600 ]]; then
    chmod 600 .env
    echo "    .env was readable by others: now mode 600"
  fi
  node_in "$1" - <<'JS' || die "fix $home/.env as reported above, then run the command again"
process.loadEnvFile('.env');
const problems = [];
if (process.env.NODE_ENV !== 'production') problems.push('NODE_ENV must be production');
if (process.env.STATE_BACKEND !== 'database') problems.push('STATE_BACKEND must be database (no Redis on cPanel)');
if (!/^(mysql|mariadb):\/\//i.test(process.env.DATABASE_URL ?? '')) {
  problems.push('DATABASE_URL must be the MySQL or MariaDB database: mysql://...');
}
if (!/^https?:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(process.env.API_URL ?? '')) {
  problems.push('API_URL must be the API address, e.g. https://api.example.com (no path)');
}
const { envValidationSchema } = require('./dist/config/env.validation');
const { error } = envValidationSchema.validate(process.env, { allowUnknown: true, abortEarly: false });
for (const detail of error?.details ?? []) problems.push(detail.message);
if (problems.length > 0) {
  console.error(`.env: ${problems.join('\n.env: ')}`);
  process.exit(1);
}
JS
}

database_has_release() { # prints yes when the database holds migrations already
  node_in "$1" - <<'JS'
process.loadEnvFile('.env');
const mariadb = require('mariadb');
const { mariaDbPoolConfig } = require('./dist/prisma/dialects/driver-adapter');
(async () => {
  const connection = await mariadb.createConnection(mariaDbPoolConfig(process.env.DATABASE_URL));
  try {
    const [row] = await connection.query(
      "SELECT COUNT(*) AS found FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '_prisma_migrations'",
    );
    console.log(Number(row.found) > 0 ? 'yes' : 'no');
  } finally {
    await connection.end();
  }
})().catch((error) => {
  console.error(`cannot reach the database: ${error.message}`);
  process.exit(1);
});
JS
}

# A mysql client option file for DATABASE_URL, so the password never reaches the command line.
write_client_options() { # write_client_options <release dir> <file>
  node_in "$1" - >"$2" <<'JS'
process.loadEnvFile('.env');
const url = new URL(process.env.DATABASE_URL);
const quoted = (value) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const lines = ['[client]', `user=${quoted(decodeURIComponent(url.username))}`, `host=${quoted(url.hostname)}`];
if (url.password !== '') lines.push(`password=${quoted(decodeURIComponent(url.password))}`);
if (url.port !== '') lines.push(`port=${url.port}`);
const socket = url.searchParams.get('socketPath');
if (socket) lines.push(`socket=${quoted(socket)}`);
console.log(lines.join('\n'));
JS
}

database_name() {
  node_in "$1" -e "process.loadEnvFile('.env'); \
console.log(decodeURIComponent(new URL(process.env.DATABASE_URL).pathname.slice(1)))"
}

# In a subshell, so its EXIT trap removes the option file whatever happens.
dump_database() ( # dump_database <release dir> <label>: prints the dump's path
  command -v mysqldump >/dev/null || exit 1
  dir=$1
  label=$2
  extra=()
  mkdir -p backups
  options=$(mktemp "$home/.emma-client.XXXXXX")
  # shellcheck disable=SC2064 # the file name is fixed now
  trap "rm -f '$options'" EXIT
  write_client_options "$dir" "$options"
  database=$(database_name "$dir")
  # A MySQL 8 client asks for histograms MariaDB lacks and writes GTID settings an import without SUPER refuses.
  if mysqldump --help 2>/dev/null | grep -q -- '--column-statistics'; then extra+=(--column-statistics=0); fi
  if mysqldump --help 2>/dev/null | grep -q -- '--set-gtid-purged'; then extra+=(--set-gtid-purged=OFF); fi
  out="backups/emma-$(date -u +%Y%m%dT%H%M%SZ)-$label.sql.gz"
  if ! mysqldump --defaults-extra-file="$options" --single-transaction --no-tablespaces --triggers \
    --hex-blob "${extra[@]}" "$database" | gzip >"$out.partial"; then
    rm -f "$out.partial"
    exit 1
  fi
  if ! gzip -dc "$out.partial" | tail -1 | grep -q '^-- Dump completed'; then
    rm -f "$out.partial"
    exit 1
  fi
  mv "$out.partial" "$out"
  echo "$out"
)

restart_app() { # restart_app <tag>: Passenger restarts the application on the next request, then emma.sh waits
  local tag=$1 api_url started marker answer="" waited=0
  api_url=$(env_value API_URL)
  # Readable by Passenger, which looks at restart.txt's time on each request (this script's umask is private).
  mkdir -p -m 755 tmp
  started=$(date -u +%s)
  touch tmp/restart.txt
  chmod 644 tmp/restart.txt
  if [[ -z "$api_url" ]] || ! command -v curl >/dev/null; then
    warn "cannot check the restart (no API_URL in .env, or no curl): open <API URL>/health/ready"
    return 0
  fi
  step "Restarting: waiting up to $wait_seconds s for $api_url/health/ready from release $tag"
  until ((waited >= wait_seconds)); do
    # Each request lets Passenger notice tmp/restart.txt and start the new process.
    answer=$(curl -sS --max-time 30 "$api_url/health/ready" 2>&1) || true
    marker=$(cat tmp/release-started 2>/dev/null || true)
    if [[ "$answer" == *'"status":"ok"'* && "$marker" == "emma-backend-$tag-cpanel "* &&
      "${marker##* }" -ge "$started" ]]; then
      return 0
    fi
    sleep 3
    waited=$(($(date -u +%s) - started))
  done
  echo "emma.sh: release $tag did not answer $api_url/health/ready within $wait_seconds s (last answer: ${answer:-none})" >&2
  echo "emma.sh: read the Passenger log (Setup Node.js App names it); $home/emma.sh rollback goes back" >&2
  return 1
}

# Passenger's startup file in the application root: notes the release it starts, for emma.sh, then starts it.
install_loader() {
  if [[ -f app.js ]] && ! grep -q "$loader_marker" app.js; then
    mv app.js "app.js.before-emma-$(date -u +%Y%m%dT%H%M%SZ)"
    echo "    moved the existing app.js aside"
  fi
  cat >app.js.new <<EOF
'use strict';

// $loader_marker (deploy/cpanel/emma.sh): Passenger's startup file. It starts the release that current links to and
// notes which in tmp/release-started, so emma.sh can tell when a restart has reached it.
const { mkdirSync, realpathSync, writeFileSync } = require('node:fs');
const { basename, join } = require('node:path');

const release = realpathSync(join(__dirname, 'current'));
try {
  mkdirSync(join(__dirname, 'tmp'), { recursive: true });
  writeFileSync(join(__dirname, 'tmp', 'release-started'), basename(release) + ' ' + Math.floor(Date.now() / 1000) + '\n');
} catch (error) {
  console.error('Could not note the release in tmp/release-started: ' + error.message);
}
require(join(release, 'app.js'));
EOF
  chmod 644 app.js.new
  mv -f app.js.new app.js
}

install_script() {
  # Copy then rename: a running emma.sh keeps reading the file it started from.
  cp "$1/emma.sh" emma.sh.new
  chmod 700 emma.sh.new
  mv -f emma.sh.new emma.sh
}

switch_to() { # switch_to <release dir>
  ln -sfn "releases/$(basename "$1")" current.new
  mv -fT current.new current
}

prune_releases() {
  local dir tag
  for dir in releases/*/; do
    dir=${dir%/}
    [[ -f "$dir/RELEASE.json" ]] || continue
    tag=$(release_value "$dir" tag)
    [[ "$tag" == "$(current_tag)" || "$tag" == "$(previous_tag)" ]] && continue
    rm -rf -- "$dir"
    step "Removed release $tag"
  done
}

checked_bundle() { # checked_bundle <dir>: prints its absolute path once it looks like a complete cPanel release
  local dir file
  dir=$(cd "$1" 2>/dev/null && pwd -P) || die "$1 is not a directory"
  [[ "$(dirname "$dir")" == "$(pwd -P)/releases" ]] || die "unpack the bundle into $home/releases/ first"
  for file in "${bundle_files[@]}"; do
    [[ -e "$dir/$file" ]] || die "$dir/$file is missing: unpack the whole zip again"
  done
  [[ "$(release_value "$dir" tag)" =~ $tag_pattern ]] || die "$dir/RELEASE.json has no valid tag"
  echo "$dir"
}

cmd_init() {
  (($# <= 1)) || die "usage: emma.sh init [<API URL>]"
  local api_url=${1:-} template key file
  [[ -z "$api_url" || "$api_url" =~ $url_pattern ]] || die "the API URL must look like https://api.example.com (no path)"
  check_home
  take_lock
  [[ ! -e .env ]] || die "$home/.env already exists: init never replaces it (it holds the encryption keys); edit it instead"
  template=$script_dir/env.template
  [[ -f "$template" ]] || die "run init with the emma.sh of an unpacked release (releases/<bundle>/emma.sh)"
  file=$(mktemp .env.XXXXXX)
  cp "$template" "$file"
  for key in "${generated_secrets[@]}"; do
    sed -i "s/^$key=\$/$key=$(od -An -vtx1 -N32 /dev/urandom | tr -d ' \n')/" "$file"
  done
  if [[ -n "$api_url" ]]; then
    for key in API_URL JWT_TOKEN_ISSUER JWT_TOKEN_AUDIENCE; do sed -i "s#^$key=\$#$key=$api_url#" "$file"; done
  fi
  chmod 600 "$file"
  mv "$file" .env
  step "Wrote $home/.env (mode 600) with generated secrets. Fill in the empty values:"
  grep -E '^[A-Z0-9_]+=$' .env | sed 's/=$//; s/^/    /' || true
  echo "Then: bash $script_dir/emma.sh deploy"
}

cmd_deploy() {
  (($# <= 1)) || die "usage: emma.sh deploy [<bundle dir>]"
  check_home
  take_lock
  need_node
  local bundle tag current previous has_release dump="" status=0 started=$SECONDS
  current=$(current_tag)
  if (($#)); then
    bundle=$(checked_bundle "$1")
  elif [[ "$(basename "$(dirname "$script_dir")")" == releases ]]; then
    bundle=$(checked_bundle "$script_dir")
  else
    [[ -n "$current" ]] || die "nothing is deployed yet: emma.sh deploy releases/<bundle dir>"
    bundle=$(bundle_of "$current") || die "the bundle of the current release $current is no longer in releases/"
    bundle=$(checked_bundle "$bundle")
  fi
  tag=$(release_value "$bundle" tag)
  step "Deploying release $tag (running now: ${current:-nothing}; Node $("$node_bin" -v))"
  ln -sfn ../../.env "$bundle/.env"
  step "Checking .env against release $tag"
  check_env "$bundle"

  has_release=$(database_has_release "$bundle") || die "fix DATABASE_URL in $home/.env, then deploy again"
  if [[ "$has_release" == yes ]]; then
    step "Backing up the database before migrating"
    dump=$(dump_database "$bundle" "predeploy-$tag") ||
      die "the backup failed (is mysqldump installed?), so nothing was migrated${current:+; release $current keeps running}"
    echo "    $dump"
  fi
  step "Applying database migrations"
  if ! node_in "$bundle" node_modules/prisma/build/index.js migrate deploy --config prisma.mysql.config.ts; then
    echo "emma.sh: the migrations failed; ${current:+release $current keeps running and }nothing else changed" >&2
    [[ -z "$dump" ]] || echo "emma.sh: the database before them: $home/$dump (restore: see the runbook)" >&2
    exit 1
  fi
  step "Installing the database guard triggers"
  node_in "$bundle" dist/prisma/mysql/install-guards.js || status=$?
  if ((status == guards_refused)); then
    warn "the host refuses triggers, so the guards are not installed; the application still checks every rule"
  elif ((status != 0)); then
    die "the guard install failed (see above)${current:+; release $current keeps running}"
  fi
  step "Checking the database against release $tag"
  status=0
  node_in "$bundle" dist/prisma/mysql/drift-check.js || status=$?
  if ((status == drift_found)); then
    warn "the drift check found the differences above: report them with the release tag; the deploy continues"
  elif ((status != 0)); then
    warn "the drift check failed (see above): report it with the release tag; the deploy continues"
  fi

  install_script "$bundle"
  install_loader
  if [[ "$tag" == "$current" ]]; then previous=$(previous_tag); else previous=$current; fi
  switch_to "$bundle"
  save_state "$tag" "$previous"
  if ! restart_app "$tag"; then
    [[ -z "$previous" ]] || echo "emma.sh: to go back to $previous: $home/emma.sh rollback" >&2
    exit 1
  fi
  prune_releases
  step "Release $tag is live after $((SECONDS - started)) s${previous:+ (previous: $previous)}"
}

cmd_restart() {
  (($# == 0)) || die "usage: emma.sh restart"
  take_lock
  need_node
  local tag
  tag=$(current_tag)
  [[ -n "$tag" ]] || die "nothing is deployed yet"
  check_env current
  restart_app "$tag"
  step "Release $tag restarted"
}

migrations_of() { find "$1/prisma/mysql/migrations" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort; }

confirm_rollback_migrations() { # <from dir> <to dir> <yes|no>
  local newer answer
  newer=$(comm -23 <(migrations_of "$1") <(migrations_of "$2"))
  echo "Database migrations are never rolled back."
  [[ -n "$newer" ]] || return 0
  echo "The release being left applied these migrations, which the previous one does not have; they stay:"
  while IFS= read -r line; do echo "  $line"; done <<<"$newer"
  echo "The previous release may fail against them. Restoring its predeploy backup undoes them but loses later data."
  [[ "$3" == yes ]] && return 0
  read -rp "Type yes to roll back anyway: " answer
  [[ "$answer" == yes ]] || die "rollback cancelled"
}

cmd_rollback() {
  local yes=no current previous from to started=$SECONDS
  case "${1:-}" in
    --yes) yes=yes ;;
    "") ;;
    *) die "usage: emma.sh rollback [--yes]" ;;
  esac
  take_lock
  need_node
  current=$(current_tag)
  previous=$(previous_tag)
  [[ -n "$previous" ]] || die "there is no previous release to roll back to"
  from=$(bundle_of "$current") || die "the current release $current is no longer in releases/"
  to=$(bundle_of "$previous") || die "the previous release $previous is no longer in releases/"
  confirm_rollback_migrations "$from" "$to" "$yes"
  step "Rolling back from $current to $previous"
  ln -sfn ../../.env "$to/.env"
  check_env "$to"
  switch_to "$to"
  save_state "$previous" "$current"
  restart_app "$previous"
  step "Rolled back to $previous in $((SECONDS - started)) s (rollback again returns to $current)"
}

cmd_owner() {
  need_node
  [[ -n "$(current_tag)" ]] || die "deploy a release first"
  local email name password again
  read -rp "Owner email: " email
  read -rp "Owner name: " name
  read -rsp "Owner password (8+ characters: upper and lower case, a digit and one of @\$!%*?&_-#): " password
  echo
  read -rsp "Repeat the password: " again
  echo
  [[ "$password" == "$again" ]] || die "the passwords differ"
  OWNER_EMAIL=$email OWNER_NAME=$name OWNER_PASSWORD=$password node_in current dist/owner-bootstrap/bootstrap-owner.js
}

cmd_guards() {
  take_lock
  need_node
  [[ -n "$(current_tag)" ]] || die "deploy a release first"
  local status=0
  node_in current dist/prisma/mysql/install-guards.js || status=$?
  ((status != guards_refused)) || die "the host refuses triggers; the application still checks every rule"
  ((status == 0)) || exit "$status"
}

cmd_backup() {
  take_lock
  need_node
  [[ -n "$(current_tag)" ]] || die "deploy a release first"
  step "Dumping the database"
  local dump
  dump=$(dump_database current manual) || die "the backup failed (is mysqldump installed? see above)"
  echo "    $dump ($(du -h "$dump" | cut -f1))"
}

cmd_status() {
  local current previous running api_url answer dumps
  current=$(current_tag)
  previous=$(previous_tag)
  echo "Store:    $home"
  echo "Release:  ${current:-none deployed}${previous:+ (previous: $previous)}"
  running=$(cat tmp/release-started 2>/dev/null || true)
  if [[ -n "$running" ]]; then
    echo "Running:  ${running% *}, started $(date -u -d "@${running##* }" '+%Y-%m-%d %H:%M UTC')"
  fi
  api_url=$(env_value API_URL)
  if [[ -n "$api_url" ]] && command -v curl >/dev/null; then
    answer=$(curl -sS --max-time 30 "$api_url/health/ready" 2>&1) || true
    echo "Health:   ${answer:-no answer} ($api_url/health/ready)"
  fi
  # Dump names start with their UTC time, so the glob's order is oldest first.
  dumps=(backups/emma-*.sql.gz)
  if ((${#dumps[@]} == 0)); then
    echo "Backups:  none in backups/"
  else
    echo "Backups:  ${#dumps[@]} in backups/, latest ${dumps[-1]#backups/} ($(du -h "${dumps[-1]}" | cut -f1))"
  fi
}

command=${1:-help}
(($# == 0)) || shift
case "$command" in
  init) cmd_init "$@" ;;
  deploy) cmd_deploy "$@" ;;
  restart) cmd_restart "$@" ;;
  rollback) cmd_rollback "$@" ;;
  owner) cmd_owner ;;
  guards) cmd_guards ;;
  backup) cmd_backup ;;
  status) cmd_status ;;
  help | -h | --help) usage ;;
  *)
    usage >&2
    exit 1
    ;;
esac
