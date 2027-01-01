#!/usr/bin/env bash
# Runs one Emma Commerce store from this directory with Docker Compose. Runbook: docs/runbooks/deploy-vps.md.
set -euo pipefail
# Without inherit_errexit a failing command inside $(...) goes unnoticed and the function prints a half result.
shopt -s inherit_errexit nullglob

usage() {
  cat <<'EOF'
Usage: ./emma.sh <command>
  init [--answers <file>]   write .env: generated secrets plus your answers (prompts, or KEY=value lines: env.template)
  deploy [<bundle dir>]     deploy an unpacked release from releases/ (no argument: the current one again, e.g. after
                            editing .env)
  rollback                  go back to the previous release (database migrations are not undone)
  backup                    dump the database into backups/ now
  restore <dump>            replace the database with a dump (the replaced database is kept aside)
  owner                     create the store's first Owner
  status                    releases, containers and backups
  logs [service] [options]  container logs, e.g. ./emma.sh logs api -f
EOF
}

readonly image=emma-backend
readonly state_file=release.state
readonly wait_seconds=300
readonly bundle_files=(RELEASE.json image.tar.gz compose.yaml Caddyfile emma.sh env.template README.txt)
readonly required_keys=(API_DOMAIN FRONTEND_URL ALLOWED_ORIGINS RESEND_API_KEY RESEND_FROM_EMAIL CLOUDINARY_CLOUD_NAME
  CLOUDINARY_API_KEY CLOUDINARY_API_SECRET GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET FACEBOOK_APP_ID FACEBOOK_APP_SECRET)
readonly optional_keys=(HUBTEL_CLIENT_ID HUBTEL_CLIENT_SECRET HUBTEL_SENDER_ID SENTRY_DSN HTTP_PORT HTTPS_PORT)
readonly hubtel_keys=(HUBTEL_CLIENT_ID HUBTEL_CLIENT_SECRET HUBTEL_SENDER_ID)
readonly tag_pattern='^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$'
readonly host_pattern='^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$'
readonly https_url_pattern='^https://[^[:space:]]+$'
readonly url_pattern='^https?://[^[:space:]]+$'
readonly email_pattern='^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
readonly sender_id_pattern='^[A-Za-z0-9 ]{1,11}$'
readonly port_pattern='^[0-9]{1,5}$'
readonly no_space_pattern='^[^[:space:]]+$'
readonly quoted_pattern="^'(.*)'$|^\"(.*)\"$"
readonly blank_or_comment_pattern='^[[:space:]]*(#.*)?$'
readonly env_check="const { error } = require('./dist/config/env.validation').envValidationSchema.validate(process.env, { allowUnknown: true, abortEarly: false }); if (error) { console.error(error.message); process.exit(1); }"

caller_dir=$PWD
script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# The emma.sh inside an unpacked bundle (<store>/releases/<bundle>/) works on the store directory two levels up.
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
step() { echo "==> $(date -u +%H:%M:%S) $*"; }

absolute_dir() { (cd "$caller_dir" && cd "$1" && pwd) || die "$1 is not a directory"; }
absolute_file() {
  local dir
  dir=$(cd "$caller_dir" && cd "$(dirname "$1")" && pwd) || die "$1 not found"
  echo "$dir/$(basename "$1")"
}

state_value() { if [[ -f $state_file ]]; then sed -n "s/^$1=//p" "$state_file"; fi; }
current_tag() { state_value EMMA_TAG; }
previous_tag() { state_value EMMA_PREVIOUS_TAG; }
save_state() {
  printf 'EMMA_TAG=%s\nEMMA_PREVIOUS_TAG=%s\n' "$1" "$2" >"$state_file.new"
  mv -f "$state_file.new" "$state_file"
}

env_value() { sed -n "s/^$1='\(.*\)'\$/\1/p" .env; }
release_value() { sed -n "s/^ *\"$2\": \"\([^\"]*\)\",\{0,1\}\$/\1/p" "$1/RELEASE.json"; }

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

compose_at() {
  local tag=$1 file=$2
  shift 2
  EMMA_TAG=$tag docker compose --project-directory "$home" -f "$file" "$@"
}
compose() { compose_at "$(current_tag)" compose.yaml "$@"; }

take_lock() {
  exec 9>.emma.lock
  flock -n 9 || die "another emma.sh command is running in $home"
}

need_docker() {
  docker info >/dev/null 2>&1 || die "cannot reach Docker as $(id -un): add the user to the docker group, then log in again"
  local version
  version=$(docker compose version --short 2>/dev/null) || die "the Docker Compose plugin is missing (docker-compose-plugin)"
  # Inline configs (the backup script) need Compose 2.23.1 or later.
  if [[ "$(printf '%s\n' 2.23.1 "${version#v}" | sort -V | head -1)" != 2.23.1 ]]; then
    die "Docker Compose $version is too old: install 2.23.1 or later from Docker's repository"
  fi
}

check_platform() {
  local server
  server=$(docker info --format '{{.OSType}}/{{.Architecture}}')
  case "$server" in
    linux/x86_64) server=linux/amd64 ;;
    linux/aarch64) server=linux/arm64 ;;
  esac
  [[ "$1" == "$server" ]] || die "the bundle is built for $1 but this server is $server (npm run release -- vps --platform $server)"
}

install_file() {
  # Copy then rename: a running emma.sh keeps reading the file it started from.
  cp "$1" "$2.new"
  chmod "$3" "$2.new"
  mv -f "$2.new" "$2"
}

random_hex() { od -An -vtx1 -N32 /dev/urandom | tr -d ' \n'; }

declare -A answer=()

is_answer_key() {
  local key
  for key in "${required_keys[@]}" "${optional_keys[@]}"; do [[ "$key" == "$1" ]] && return 0; done
  return 1
}

is_required() {
  local key
  for key in "${required_keys[@]}"; do [[ "$key" == "$1" ]] && return 0; done
  return 1
}

answer_problem() {
  local key=$1 value=$2
  if [[ -z "$value" ]]; then
    if is_required "$key"; then echo "is required"; fi
    return 0
  fi
  if [[ "$value" == *"'"* ]]; then
    echo "must not contain a single quote"
    return 0
  fi
  case "$key" in
    API_DOMAIN) [[ "$value" =~ $host_pattern ]] || echo "must be a host name such as api.example.com" ;;
    FRONTEND_URL) [[ "$value" =~ $https_url_pattern && ${#value} -le 100 ]] || echo "must be an https:// URL of 100 characters at most" ;;
    RESEND_FROM_EMAIL) [[ "$value" =~ $email_pattern ]] || echo "must be an email address" ;;
    HUBTEL_SENDER_ID) [[ "$value" =~ $sender_id_pattern ]] || echo "must be 1 to 11 letters, digits or spaces" ;;
    SENTRY_DSN) [[ "$value" =~ $url_pattern ]] || echo "must be an http(s) URL" ;;
    HTTP_PORT | HTTPS_PORT) [[ "$value" =~ $port_pattern ]] || echo "must be a port number" ;;
    *) [[ "$value" =~ $no_space_pattern ]] || echo "must not contain spaces" ;;
  esac
}

ask() { # ask <key> <question> [default] [hidden]
  local key=$1 question=$2 default=${3:-} hidden=${4:-} value problem
  [[ -z "$default" ]] || question="$question [$default]"
  while :; do
    if [[ -n "$hidden" ]]; then
      read -rsp "$question: " value
      echo
    else
      read -rp "$question: " value
    fi
    value=${value:-$default}
    problem=$(answer_problem "$key" "$value")
    [[ -n "$problem" ]] || break
    echo "  $key $problem" >&2
  done
  answer[$key]=$value
}

prompt_answers() {
  echo "Answers for $home/.env; secrets are not shown as you type (env.template explains each one)."
  ask API_DOMAIN "API host name, with a DNS A record pointing at this server (e.g. api.myshop.com)"
  ask FRONTEND_URL "Storefront URL (https://...)"
  ask ALLOWED_ORIGINS "Browser origins allowed to call the API, comma-separated" "${answer[FRONTEND_URL]}"
  ask RESEND_API_KEY "Resend API key" "" hidden
  ask RESEND_FROM_EMAIL "Sender email address (verified in Resend)"
  ask CLOUDINARY_CLOUD_NAME "Cloudinary cloud name"
  ask CLOUDINARY_API_KEY "Cloudinary API key"
  ask CLOUDINARY_API_SECRET "Cloudinary API secret" "" hidden
  ask GOOGLE_CLIENT_ID "Google OAuth client id"
  ask GOOGLE_CLIENT_SECRET "Google OAuth client secret" "" hidden
  ask FACEBOOK_APP_ID "Facebook app id"
  ask FACEBOOK_APP_SECRET "Facebook app secret" "" hidden
  local hubtel
  read -rp "Send SMS through Hubtel (cash on delivery, guest checkout and delivery codes need it)? [y/N]: " hubtel
  if [[ "$hubtel" =~ ^[Yy] ]]; then
    ask HUBTEL_CLIENT_ID "Hubtel client id"
    ask HUBTEL_CLIENT_SECRET "Hubtel client secret" "" hidden
    ask HUBTEL_SENDER_ID "Hubtel sender id (1-11 letters, digits or spaces)"
  fi
  ask SENTRY_DSN "Sentry DSN (empty: no error tracking)"
}

read_answers() {
  local file=$1 line key value number=0
  [[ -f "$file" ]] || die "answers file $file not found"
  while IFS= read -r line || [[ -n "$line" ]]; do
    number=$((number + 1))
    line=${line%$'\r'}
    [[ "$line" =~ $blank_or_comment_pattern ]] && continue
    [[ "$line" == *=* ]] || die "$file line $number: expected KEY=value"
    key=${line%%=*}
    value=${line#*=}
    if [[ "$value" =~ $quoted_pattern ]]; then value=${BASH_REMATCH[1]}${BASH_REMATCH[2]}; fi
    is_answer_key "$key" || die "$file line $number: unknown key $key"
    answer[$key]=$value
  done <"$file"
  [[ -n "${answer[ALLOWED_ORIGINS]:-}" ]] || answer[ALLOWED_ORIGINS]=${answer[FRONTEND_URL]:-}
}

check_answers() {
  local key problem problems=() hubtel_given=0
  for key in "${required_keys[@]}" "${optional_keys[@]}"; do
    problem=$(answer_problem "$key" "${answer[$key]:-}")
    [[ -z "$problem" ]] || problems+=("$key $problem")
  done
  for key in "${hubtel_keys[@]}"; do [[ -z "${answer[$key]:-}" ]] || hubtel_given=$((hubtel_given + 1)); done
  ((hubtel_given == 0 || hubtel_given == ${#hubtel_keys[@]})) || problems+=("give all three HUBTEL_* values or none")
  ((${#problems[@]} == 0)) || die "$(printf '%s; ' "${problems[@]}")"
}

env_line() { printf "%s='%s'\n" "$1" "$2"; }

write_env() {
  local file key
  file=$(mktemp .env.XXXXXX)
  {
    echo "# Written by emma.sh init $(date -u +%Y-%m-%dT%H:%MZ). Keep a copy off this server, apart from the backups: a"
    echo "# restored database is unusable without the same MFA_ENCRYPTION_KEY and PAYMENT_CONFIG_ENCRYPTION_KEY."
    for key in "${required_keys[@]}" "${optional_keys[@]}"; do
      [[ -z "${answer[$key]:-}" ]] || env_line "$key" "${answer[$key]}"
    done
    env_line TRUST_PROXY 1
    env_line JWT_TOKEN_ISSUER "https://${answer[API_DOMAIN]}"
    env_line JWT_TOKEN_AUDIENCE "https://${answer[API_DOMAIN]}"
    for key in JWT_SECRET JWT_REFRESH_SECRET JWT_RESET_SECRET MFA_ENCRYPTION_KEY PAYMENT_CONFIG_ENCRYPTION_KEY \
      POSTGRES_PASSWORD REDIS_PASSWORD; do
      env_line "$key" "$(random_hex)"
    done
    env_line BACKUP_OWNER "$(id -u):$(id -g)"
  } >"$file"
  mv "$file" .env
}

init_env() {
  [[ ! -e .env ]] || die "$home/.env already exists: init never replaces it (it holds the encryption keys); edit it instead"
  if [[ -n "$1" ]]; then
    read_answers "$1"
  else
    [[ -t 0 ]] || die "$home/.env is missing: run emma.sh init from a terminal, or with --answers <file>"
    prompt_answers
  fi
  check_answers
  chmod 700 "$home"
  write_env
  step "Wrote $home/.env (readable by $(id -un) only)"
}

cmd_init() {
  local answers_file=""
  while (($#)); do
    case "$1" in
      --answers)
        answers_file=$(absolute_file "${2:?--answers needs a file}")
        shift 2
        ;;
      *) die "unknown option $1 (init [--answers <file>])" ;;
    esac
  done
  take_lock
  init_env "$answers_file"
}

dump_database() { # dump_database <label> [<tag> <compose file>]: prints the dump's path
  local out
  out=$(compose_at "${2:-$(current_tag)}" "${3:-compose.yaml}" run --rm --no-deps -T backup \
    sh -c 'exec su-exec "$BACKUP_OWNER" sh /usr/local/bin/emma-backup "$1"' emma-backup "$1") || return 1
  [[ "$out" == */backups/emma-*.dump ]] || return 1
  echo "backups/${out##*/}"
}

load_image() {
  if docker image inspect "$image:$2" >/dev/null 2>&1; then
    step "Image $image:$2 is already loaded"
    return
  fi
  step "Loading image $image:$2"
  docker load -i "$1/image.tar.gz"
  docker image inspect "$image:$2" >/dev/null 2>&1 || die "$1/image.tar.gz does not hold $image:$2"
}

migrations_in() { docker run --rm --entrypoint ls "$image:$1" prisma/migrations | grep -v '\.toml$' | sort; }

start_release() { # start_release [<Caddyfile checksum before the release files changed>]
  local tag
  tag=$(current_tag)
  step "Starting release $tag (waiting up to $wait_seconds s for the API and the worker to be healthy)"
  if ! compose up -d --wait --wait-timeout "$wait_seconds" --remove-orphans api worker caddy backup; then
    echo "emma.sh: release $tag did not start cleanly: see $home/emma.sh status, then logs <service>" >&2
    [[ -z "$(previous_tag)" ]] || echo "emma.sh: to go back to $(previous_tag): $home/emma.sh rollback" >&2
    exit 1
  fi
  # Caddy reads its file through a bind mount of the old inode until the container is recreated.
  if [[ -n "${1:-}" && "$1" != "$(cksum <Caddyfile)" ]]; then
    step "The Caddyfile changed: restarting Caddy"
    compose up -d --wait --no-deps --force-recreate caddy
  fi
}

prune_releases() {
  local dir tag keep_current keep_previous
  keep_current=$(current_tag)
  keep_previous=$(previous_tag)
  for dir in releases/*/; do
    dir=${dir%/}
    [[ -f "$dir/RELEASE.json" ]] || continue
    tag=$(release_value "$dir" tag)
    [[ "$tag" == "$keep_current" || "$tag" == "$keep_previous" ]] && continue
    if docker image inspect "$image:$tag" >/dev/null 2>&1; then
      docker image rm "$image:$tag" >/dev/null || echo "emma.sh: could not remove the image $image:$tag" >&2
    fi
    rm -rf -- "$dir"
    step "Removed release $tag"
  done
}

# A database made by the alpine image sorts text by bytes; its indexes would be out of order under the Debian image.
refuse_musl_database() {
  compose up -d --wait --wait-timeout "$wait_seconds" postgres
  [[ "$(compose exec -T postgres psql -XAt -U emma -d emma -c "SELECT version() LIKE '%musl%' AND to_regclass('public._prisma_migrations') IS NOT NULL")" != t ]] ||
    die "the database was made by the postgres alpine image, which this release replaces; move it first as the runbook's \"Moving the database off the alpine image\" says"
}

cmd_deploy() {
  (($# <= 1)) || die "usage: emma.sh deploy [<bundle dir>]"
  need_docker
  take_lock
  local bundle tag file current previous dump="" caddy_before="" started=$SECONDS
  current=$(current_tag)
  if (($#)); then
    bundle=$(absolute_dir "$1")
  else
    [[ -n "$current" ]] || die "nothing is deployed yet: emma.sh deploy releases/<bundle dir>"
    bundle=$(bundle_of "$current") || die "the bundle of the current release $current is no longer in releases/"
  fi
  [[ "$(dirname "$bundle")" == "$home/releases" ]] || die "unpack the bundle into $home/releases/ first"
  for file in "${bundle_files[@]}"; do [[ -f "$bundle/$file" ]] || die "$bundle/$file is missing"; done
  tag=$(release_value "$bundle" tag)
  [[ "$tag" =~ $tag_pattern ]] || die "$bundle/RELEASE.json has no valid tag"
  check_platform "$(release_value "$bundle" platform)"
  local new=(compose_at "$tag" "$bundle/compose.yaml")

  step "Deploying release $tag (running now: ${current:-nothing})"
  if [[ ! -f .env ]]; then init_env ""; fi
  mkdir -p backups
  chmod 700 "$home" backups
  load_image "$bundle" "$tag"
  step "Checking .env against release $tag"
  "${new[@]}" run --rm --no-deps -T api node -e "$env_check" || die "fix $home/.env as reported above, then deploy again"
  [[ -z "$current" ]] || refuse_musl_database
  step "Starting Postgres and Redis"
  "${new[@]}" up -d --wait --wait-timeout "$wait_seconds" postgres redis
  if [[ "$("${new[@]}" exec -T postgres psql -XAt -U emma -d emma \
    -c "SELECT to_regclass('public._prisma_migrations') IS NOT NULL")" == t ]]; then
    step "Backing up the database before migrating"
    dump=$(dump_database "predeploy-$tag" "$tag" "$bundle/compose.yaml") ||
      die "the backup failed, so nothing was migrated; ${current:+release $current keeps running}"
    echo "    $dump"
  fi
  step "Applying database migrations"
  if ! "${new[@]}" run --rm --no-deps migrate; then
    echo "emma.sh: the migrations failed; ${current:+release $current keeps running and }nothing else changed" >&2
    [[ -z "$dump" ]] || echo "emma.sh: to put the database back as it was: $home/emma.sh restore $dump" >&2
    exit 1
  fi

  [[ ! -f Caddyfile ]] || caddy_before=$(cksum <Caddyfile)
  install_file "$bundle/compose.yaml" compose.yaml 644
  install_file "$bundle/Caddyfile" Caddyfile 644
  install_file "$bundle/emma.sh" emma.sh 755
  if [[ "$tag" == "$current" ]]; then previous=$(previous_tag); else previous=$current; fi
  save_state "$tag" "$previous"
  start_release "$caddy_before"
  prune_releases
  step "Release $tag is live after $((SECONDS - started)) s: https://$(env_value API_DOMAIN)"
}

confirm_rollback_migrations() {
  local newer answer
  newer=$(comm -23 <(migrations_in "$1") <(migrations_in "$2"))
  echo "Database migrations are never rolled back."
  [[ -n "$newer" ]] || return 0
  echo "Release $1 applied these migrations, which release $2 does not have; they stay:"
  sed 's/^/  /' <<<"$newer"
  echo "Release $2 may fail against them. Restoring backups/*-predeploy-$1.dump undoes them but loses later data."
  read -rp "Type yes to roll back anyway: " answer
  [[ "$answer" == yes ]] || die "rollback cancelled"
}

cmd_rollback() {
  need_docker
  take_lock
  local current previous bundle caddy_before started=$SECONDS
  current=$(current_tag)
  previous=$(previous_tag)
  [[ -n "$previous" ]] || die "there is no previous release to roll back to"
  docker image inspect "$image:$previous" >/dev/null 2>&1 || die "the image $image:$previous is gone: deploy its bundle instead"
  confirm_rollback_migrations "$current" "$previous"
  step "Rolling back from $current to $previous"
  caddy_before=$(cksum <Caddyfile)
  if bundle=$(bundle_of "$previous"); then
    install_file "$bundle/compose.yaml" compose.yaml 644
    install_file "$bundle/Caddyfile" Caddyfile 644
  fi
  save_state "$previous" "$current"
  start_release "$caddy_before"
  step "Rolled back to $previous in $((SECONDS - started)) s (rollback again returns to $current)"
}

cmd_backup() {
  need_docker
  take_lock
  [[ -n "$(current_tag)" ]] || die "nothing is deployed yet"
  step "Dumping the database"
  local dump
  dump=$(dump_database manual) || die "the backup failed"
  echo "    $dump"
}

postgres_admin() {
  local sql args=()
  for sql in "$@"; do args+=(-c "$sql"); done
  compose exec -T postgres psql -X -q -v ON_ERROR_STOP=1 -U emma -d postgres "${args[@]}" >/dev/null
}

warn_if_behind() {
  local missing
  missing=$(comm -23 <(migrations_in "$(current_tag)") <(compose exec -T postgres psql -XAt -U emma -d emma -c \
    "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL" | sort))
  [[ -z "$missing" ]] || echo "emma.sh: the restored database lacks $(wc -l <<<"$missing") migration(s) of release \
$(current_tag): deploy it again to apply them, or roll back to the release the dump came from" >&2
}

cmd_restore() {
  (($# == 1)) || die "usage: emma.sh restore <dump file>"
  need_docker
  local dump kept answer started
  dump=$(absolute_file "$1")
  [[ -f "$dump" ]] || die "$dump not found"
  take_lock
  [[ -n "$(current_tag)" ]] || die "deploy a release before restoring into it"
  kept="emma_before_restore_$(date -u +%Y%m%d%H%M%S)"
  echo "This replaces the database emma with $(basename "$dump"); the current one is kept as $kept."
  read -rp "Type the database name (emma) to continue: " answer
  [[ "$answer" == emma ]] || die "restore cancelled"
  started=$SECONDS
  step "Stopping the API, the worker and the backup job"
  compose stop api worker backup
  step "Keeping the current database as $kept"
  postgres_admin "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'emma' AND pid <> pg_backend_pid()" \
    "ALTER DATABASE emma RENAME TO $kept" "CREATE DATABASE emma"
  step "Restoring $(basename "$dump")"
  if ! compose exec -T postgres pg_restore -U emma -d emma --no-owner --no-privileges --exit-on-error <"$dump"; then
    echo "emma.sh: the restore failed: putting the previous database back" >&2
    postgres_admin "DROP DATABASE emma" "ALTER DATABASE $kept RENAME TO emma"
    start_release
    exit 1
  fi
  compose exec -T postgres vacuumdb -q -U emma -d emma --analyze-only
  warn_if_behind
  start_release
  step "Restored in $((SECONDS - started)) s. Once you are sure, drop the replaced database:"
  echo "    cd $home && docker compose exec postgres dropdb -U emma $kept"
}

cmd_owner() {
  need_docker
  [[ -n "$(current_tag)" ]] || die "deploy a release first"
  local email name password again
  read -rp "Owner email: " email
  read -rp "Owner name: " name
  read -rsp "Owner password (8+ characters: upper and lower case, a digit and one of @\$!%*?&_-#): " password
  echo
  read -rsp "Repeat the password: " again
  echo
  [[ "$password" == "$again" ]] || die "the passwords differ"
  OWNER_EMAIL=$email OWNER_NAME=$name OWNER_PASSWORD=$password compose run --rm --no-deps -T \
    -e OWNER_EMAIL -e OWNER_NAME -e OWNER_PASSWORD api node dist/owner-bootstrap/bootstrap-owner.js
}

cmd_status() {
  local current previous dumps
  current=$(current_tag)
  previous=$(previous_tag)
  echo "Store:    $home"
  echo "Release:  ${current:-none deployed}${previous:+ (previous: $previous)}"
  [[ -z "$current" ]] || compose ps -a --format 'table {{.Service}}\t{{.Status}}\t{{.Ports}}'
  # Dump names start with their UTC time, so the glob's order is oldest first.
  dumps=(backups/emma-*.dump)
  if ((${#dumps[@]} == 0)); then
    echo "Backups:  none yet"
    return
  fi
  echo "Backups:  ${#dumps[@]} in backups/, latest ${dumps[-1]#backups/} ($(du -h "${dumps[-1]}" | cut -f1))"
}

command=${1:-help}
(($# == 0)) || shift
case "$command" in
  init) cmd_init "$@" ;;
  deploy) cmd_deploy "$@" ;;
  rollback) cmd_rollback ;;
  backup) cmd_backup ;;
  restore) cmd_restore "$@" ;;
  owner) cmd_owner ;;
  status) cmd_status ;;
  logs) compose logs --tail=200 "$@" ;;
  help | -h | --help) usage ;;
  *)
    usage >&2
    exit 1
    ;;
esac
