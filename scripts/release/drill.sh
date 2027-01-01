#!/usr/bin/env bash
# Release drill (P12-V): builds a VPS bundle, then ships it with `npm run deploy` over real scp and ssh to a throwaway
# "VPS": an Ubuntu 24.04 container with sshd and the Docker CLI, driving this machine's Docker through its socket. There
# emma.sh runs init --answers, deploy, owner, backup, a timed restore, an update to a second tag and a rollback, and
# /health/ready plus a public GraphQL query are checked through Caddy (internal CA for localhost, curl -k) after each
# change. Prints a timed report and exits non-zero on any failure. Needs bash, Docker, node/npm, ssh, scp, ssh-keygen,
# curl and gzip. Runbook: docs/runbooks/deploy-vps.md.
#
# Usage, from the repo root or a worktree: bash scripts/release/drill.sh [--bundle <path>] [--keep] [--uat] [--cleanup]
#   --bundle <path>  deploy this bundle instead of building one (npm run release -- vps --allow-dirty)
#   --keep           leave the VPS, the store's containers, volumes and images in place (remove them with --cleanup)
#   --uat            stop once the store is live and keep it for user acceptance testing (P12-U.1): Caddy on
#                    127.0.0.1:18080/18443, the demo store seeded instead of `emma.sh owner`, Paystack, Resend, Hubtel
#                    and Cloudinary answered by the stand-ins (ops/loadtest/stubs/, messages readable on :18090);
#                    sign-in details in tmp/uat/vps/demo-accounts.md. Implies --keep; no backup, update or rollback
#   --cleanup        only remove what an earlier --keep run left behind
set -euo pipefail

bundle=""
keep=false
uat=false
cleanup_only=false
while (($#)); do
  case "$1" in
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
      echo "Unknown option '$1'. Usage: drill.sh [--bundle <path>] [--keep] [--uat] [--cleanup]" >&2
      exit 1
      ;;
  esac
done

cd "$(git rev-parse --show-toplevel)"
export MSYS_NO_PATHCONV=1 # Git Bash would rewrite the container paths below into Windows paths

out=tmp/release-drill
vps_image=emma-release-drill-vps
vps=emma-release-drill-vps
ssh_host=emma-drill-vps
# Compose inside the VPS sends bind-mount paths to this machine's Docker, so the store sits at the same path in both.
# Not under /var/tmp: Docker Desktop's VM mounts it noexec, and the drill runs the installed ./emma.sh directly.
store_root=/var/lib/emma-release-drill
store=$store_root/emma-drill
project=emma-drill
uat_stubs=emma-uat-vps-stubs
uat_dir=tmp/uat/vps
stamp=$(date -u +%Y%m%dT%H%M%SZ)
report="$out/drill-$stamp.txt"
full_log="$out/drill-$stamp.log"

warn() { echo "warning: $*" >&2; }

remove_drill_resources() {
  local filter="label=com.docker.compose.project=$project" ids tag
  if docker container inspect "$vps" >/dev/null 2>&1; then
    docker exec -u deploy "$vps" sh -c "cd $store && docker compose down -v --remove-orphans" >/dev/null 2>&1 ||
      warn "docker compose down in the VPS failed; removing by label"
  fi
  mapfile -t ids < <(docker ps -aq --filter "$filter")
  ((${#ids[@]} == 0)) || docker rm -f "${ids[@]}" >/dev/null || warn "could not remove containers ${ids[*]}"
  mapfile -t ids < <(docker volume ls -q --filter "$filter")
  ((${#ids[@]} == 0)) || docker volume rm "${ids[@]}" >/dev/null || warn "could not remove volumes ${ids[*]}"
  mapfile -t ids < <(docker network ls -q --filter "$filter")
  ((${#ids[@]} == 0)) || docker network rm "${ids[@]}" >/dev/null || warn "could not remove networks ${ids[*]}"
  if docker container inspect "$vps" >/dev/null 2>&1; then docker rm -f "$vps" >/dev/null || warn "could not remove $vps"; fi
  if docker container inspect "$uat_stubs" >/dev/null 2>&1; then
    docker rm -f "$uat_stubs" >/dev/null || warn "could not remove $uat_stubs"
  fi
  docker run --rm -v "$(dirname "$store_root"):/host-dir" alpine:3.22 rm -rf "/host-dir/$(basename "$store_root")" ||
    warn "could not remove $store_root on the Docker host"
  if [[ -f "$out/tags" ]]; then
    while read -r tag; do
      if docker image inspect "emma-backend:$tag" >/dev/null 2>&1; then
        docker image rm "emma-backend:$tag" >/dev/null || warn "could not remove emma-backend:$tag"
      fi
    done <"$out/tags"
  fi
  if docker image inspect "$vps_image" >/dev/null 2>&1; then
    docker image rm "$vps_image" >/dev/null || warn "could not remove $vps_image"
  fi
  if [[ -f "$out/built-bundle" ]]; then rm -f -- "$(cat "$out/built-bundle")"; fi
  rm -rf -- "$out/ssh" "$out/bundle2" "$out/answers.env" "$out/tags" "$out/built-bundle" "$out"/emma-backend-*-vps.tar
}

if $cleanup_only; then
  remove_drill_resources
  echo "Removed the drill's VPS, store containers, volumes, images and bundles."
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
    tail -25 "$full_log" >&2 || true
  fi
  if $keep; then
    echo "Kept: VPS container $vps (ssh -F $out/ssh/config $ssh_host), compose project $project (remove: --cleanup)"
  else
    remove_drill_resources
  fi
  exit $status
}

exec 3>&1 4>&2
mkdir -p "$out"
remove_drill_resources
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
  log "$(printf '%-56s %7s s' "$name" "$seconds")"
}
random_hex() { node -e "process.stdout.write(require('node:crypto').randomBytes($1).toString('hex'))"; }
# Free for TCP and UDP (Caddy also publishes 443/udp) and below the ephemeral range, where Windows reserves blocks.
free_ports() { # free_ports <n>: n distinct ports, one per line
  node -e "
    const net = require('node:net');
    const dgram = require('node:dgram');
    const free = (port) => new Promise((resolve) => {
      const tcp = net.createServer().once('error', () => resolve(false));
      tcp.listen(port, '0.0.0.0', () => {
        const udp = dgram.createSocket('udp4').once('error', () => tcp.close(() => resolve(false)));
        udp.bind(port, '0.0.0.0', () => udp.close(() => tcp.close(() => resolve(true))));
      });
    });
    (async () => {
      const ports = new Set();
      while (ports.size < $1) {
        const port = 20000 + Math.floor(Math.random() * 20000);
        if (!ports.has(port) && (await free(port))) ports.add(port);
      }
      console.log([...ports].join('\n'));
    })();"
}
on_vps() { ssh -F "$out/ssh/config" "$ssh_host" "$@"; }
sql_on_vps() { on_vps "cd $store && docker compose exec -T postgres psql -XAt -v ON_ERROR_STOP=1 -U emma -d emma"; }
https_get() { curl -sk --max-time 10 --resolve "localhost:$https_port:127.0.0.1" "$@"; }

build_bundle() {
  npm run --silent release -- vps --allow-dirty
  bundle=$(ls -t release/emma-backend-*-vps.tar | head -1)
  echo "$bundle" >"$out/built-bundle"
}

start_vps() {
  mkdir -p "$out/ssh"
  ssh-keygen -q -t ed25519 -N '' -C emma-release-drill -f "$out/ssh/id_ed25519"
  local dir
  dir=$(cd "$out/ssh" && { pwd -W 2>/dev/null || pwd; })
  cat >"$out/ssh/config" <<EOF
Host $ssh_host
  HostName 127.0.0.1
  Port $ssh_port
  User deploy
  IdentityFile "$dir/id_ed25519"
  IdentitiesOnly yes
  UserKnownHostsFile "$dir/known_hosts"
  StrictHostKeyChecking accept-new
  LogLevel ERROR
EOF
  docker build -q -t "$vps_image" - <<'EOF'
FROM docker:29-cli AS docker-cli
FROM ubuntu:24.04
RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends openssh-server \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --create-home --shell /bin/bash deploy \
  && usermod --password '*' deploy \
  && mkdir -p /run/sshd \
  && printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n' >/etc/ssh/sshd_config.d/drill.conf
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker-cli /usr/local/libexec/docker/cli-plugins/docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose
COPY <<'START' /usr/local/bin/vps-start
#!/bin/sh
set -e
group=$(getent group "$(stat -c %g /var/run/docker.sock)" | cut -d: -f1)
[ -n "$group" ] || { groupadd --gid "$(stat -c %g /var/run/docker.sock)" docker-host; group=docker-host; }
usermod -aG "$group" deploy
install -d -o deploy -g deploy -m 700 /home/deploy/.ssh
printf '%s\n' "$AUTHORIZED_KEY" >/home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys "$STORE_ROOT"
chmod 600 /home/deploy/.ssh/authorized_keys
exec /usr/sbin/sshd -D -e
START
RUN chmod 755 /usr/local/bin/vps-start
CMD ["/usr/local/bin/vps-start"]
EOF
  docker run -d --name "$vps" -p "127.0.0.1:$ssh_port:22" -e "AUTHORIZED_KEY=$(cat "$out/ssh/id_ed25519.pub")" \
    -e "STORE_ROOT=$store_root" -v /var/run/docker.sock:/var/run/docker.sock -v "$store_root:$store_root" \
    "$vps_image" >/dev/null
  local tries=0
  until on_vps true 2>/dev/null; do
    ((++tries < 60)) || return 1
    sleep 0.5
  done
}

init_store() {
  local name="emma-backend-$tag1-vps"
  local hubtel=""
  # Fake values: the stand-ins accept any key; the secret is still random, as an operator's would be.
  $uat && hubtel="HUBTEL_CLIENT_ID=uat-hubtel-client
HUBTEL_CLIENT_SECRET=$(random_hex 16)
HUBTEL_SENDER_ID=Emma UAT"
  cat >"$out/answers.env" <<EOF
API_DOMAIN=localhost
FRONTEND_URL=https://shop.drill.example.com
ALLOWED_ORIGINS=https://shop.drill.example.com
$hubtel
RESEND_API_KEY=re_drill_$(random_hex 16)
RESEND_FROM_EMAIL=shop@drill.example.com
CLOUDINARY_CLOUD_NAME=drill-cloud
CLOUDINARY_API_KEY=drill-cloudinary-key
CLOUDINARY_API_SECRET=$(random_hex 24)
GOOGLE_CLIENT_ID=drill-google-client
GOOGLE_CLIENT_SECRET=$(random_hex 24)
FACEBOOK_APP_ID=drill-facebook-app
FACEBOOK_APP_SECRET=$(random_hex 24)
HTTP_PORT=$http_port
HTTPS_PORT=$https_port
EOF
  on_vps "mkdir -p $store/releases"
  (cd "$(dirname "$bundle")" && scp -q -F "$OLDPWD/$out/ssh/config" "$(basename "$bundle")" "$ssh_host:$store/releases/")
  on_vps "cd $store/releases && tar -xf $name.tar && rm $name.tar"
  on_vps "cat >$store_root/answers.env" <"$out/answers.env"
  on_vps "bash $store/releases/$name/emma.sh init --answers $store_root/answers.env && rm $store_root/answers.env"
  if $uat; then
    # Not operator answers but the outside world of a test host: the providers' stand-ins. Compose gives the API no
    # volume for the stand-ins' CA, so outgoing TLS is not verified here (the only change from a real server).
    on_vps "cat >>$store/.env" <<EOF
RESEND_BASE_URL=http://$uat_stubs:8080
PAYSTACK_SECRET_KEY=sk_test_uat_$(random_hex 16)
NODE_TLS_REJECT_UNAUTHORIZED=0
EOF
  fi
  on_vps "stat -c '%a %U' $store/.env && grep -c . $store/.env"
}

deploy_bundle() {
  npm run --silent deploy -- vps "$ssh_host" --ssh-config "$out/ssh/config" --dir "$store" --bundle "$1" </dev/null
}

check_through_caddy() {
  local what=$1 ready="" graphql tries=0
  until ready=$(https_get "https://localhost:$https_port/health/ready") && [[ "$ready" == *'"status":"ok"'* ]]; do
    ((++tries < 30)) || fail "$what: /health/ready through Caddy answered: ${ready:-nothing}"
    sleep 1
  done
  graphql=$(https_get -H 'Content-Type: application/json' --data '{"query":"{ storeFeatures { key enabled } }"}' \
    "https://localhost:$https_port/graphql")
  [[ "$graphql" == *'"storeFeatures":[{'* ]] || fail "$what: the storeFeatures query through Caddy answered: $graphql"
  log "  $what: /health/ready ok and storeFeatures answered, through Caddy over HTTPS"
}

check_state() {
  local state
  state=$(on_vps "cat $store/release.state")
  [[ "$state" == *"EMMA_TAG=$1"* && "$state" == *"EMMA_PREVIOUS_TAG=$2"* ]] ||
    fail "release.state should be current $1, previous ${2:-none}; it is: $state"
  log "  release.state: current $1, previous ${2:-none}"
}

check_exposure() {
  local redirect published
  # No -o /dev/null: with MSYS_NO_PATHCONV a Windows curl would get that path as it is.
  redirect=$(curl -s -w '\n%{http_code} %{redirect_url}' "http://localhost:$http_port/health/ready" | tail -n 1)
  [[ "$redirect" == 308\ https://* ]] || fail "plain HTTP should redirect to HTTPS, got: $redirect"
  published=$(docker ps --filter "label=com.docker.compose.project=$project" \
    --format '{{.Label "com.docker.compose.service"}} {{.Ports}}' | grep -- '->' | cut -d' ' -f1 | sort -u | tr '\n' ' ')
  [[ "$published" == "caddy " ]] || fail "only caddy may publish host ports; these do: $published"
  log "  HTTP redirects to HTTPS (308); only caddy publishes host ports"
}

create_owner() {
  owner_email="owner-$(random_hex 4)@drill.example.com"
  local password
  password="Drill-$(random_hex 8)-Aa1#"
  printf '%s\n' "$owner_email" "Drill Owner" "$password" "$password" | on_vps "$store/emma.sh owner" | tee "$out/owner.txt"
  grep -q 'Owner created' "$out/owner.txt"
}

take_backup() {
  on_vps "$store/emma.sh backup" | tee "$out/backup.txt"
  dump=$(grep -o 'backups/emma-[^ ]*-manual\.dump' "$out/backup.txt" | tail -1)
  [[ -n "$dump" ]]
}

restore_backup() { printf 'emma\n' | on_vps "$store/emma.sh restore $store/$dump"; }

check_restore() {
  local owners leftover kept
  owners=$(sql_on_vps <<<"SELECT count(*) FROM \"User\" WHERE email = '$owner_email';")
  leftover=$(sql_on_vps <<<"SELECT to_regclass('public.drill_after_backup') IS NULL;")
  kept=$(sql_on_vps <<<"SELECT count(*) FROM pg_database WHERE datname LIKE 'emma_before_restore_%';")
  [[ "$owners" == 1 ]] || fail "after the restore the Owner from before the backup is missing ($owners)"
  [[ "$leftover" == t ]] || fail "after the restore a table created after the backup is still there"
  [[ "$kept" == 1 ]] || fail "the replaced database was not kept aside ($kept)"
  log "  restore: data from the dump is back, a table created after it is gone, the old database kept aside"
}

make_second_bundle() {
  local work="$out/bundle2" name1="emma-backend-$tag1-vps"
  tag2="$(date -u +%Y%m%d-%H%M)-drill2"
  local name2="emma-backend-$tag2-vps"
  echo "$tag2" >>"$out/tags"
  mkdir -p "$work"
  tar -xf "$bundle" -C "$work" --exclude='*/image.tar.gz'
  mv "$work/$name1" "$work/$name2"
  sed -i "s/$tag1/$tag2/g" "$work/$name2/RELEASE.json"
  docker tag "emma-backend:$tag1" "emma-backend:$tag2"
  docker save "emma-backend:$tag2" | gzip -1 >"$work/$name2/image.tar.gz"
  docker image rm "emma-backend:$tag2" >/dev/null
  bundle2="$out/$name2.tar"
  tar -cf "$bundle2" -C "$work" "$name2"
  rm -rf "$work"
}

start_uat_stubs() {
  docker build -q -t emma-uat-stubs ops/loadtest/stubs >/dev/null
  docker run -d --name "$uat_stubs" --network "${project}_default" --network-alias api.paystack.co \
    --network-alias smsc.hubtel.com --network-alias api.cloudinary.com -e STUB_KEEP_CONTENT=1 \
    -p 127.0.0.1:18090:8080 emma-uat-stubs >/dev/null
  local tries=0
  until curl -sf --max-time 2 http://127.0.0.1:18090/health >/dev/null; do
    ((++tries < 60)) || return 1
    sleep 1
  done
}

seed_demo_store() {
  local env_file
  env_file=$(on_vps "cat $store/.env")
  env_value() { sed -n "s/^$1='\\(.*\\)'$/\\1/p" <<<"$env_file"; } # emma.sh writes KEY='value'
  UAT_DATABASE_URL="postgresql://emma:$(env_value POSTGRES_PASSWORD)@postgres:5432/emma" \
    UAT_MFA_ENCRYPTION_KEY=$(env_value MFA_ENCRYPTION_KEY) \
    bash scripts/release/uat-seed.sh "${project}_default" postgres "$uat_dir"
  # Seeded rows bypass the caches; a fresh start serves them from the first request.
  on_vps "cd $store && EMMA_TAG=$tag1 docker compose restart api worker"
}

if $uat; then
  ssh_port=$(free_ports 1)
  http_port=18080
  https_port=18443
else
  { read -r ssh_port && read -r http_port && read -r https_port; } < <(free_ports 3)
fi
log "Release drill $stamp: VPS container $vps (ssh 127.0.0.1:$ssh_port), store $store, Caddy :$http_port/:$https_port"

: >"$out/tags"
if [[ -z "$bundle" ]]; then
  timed "release: npm run release -- vps --allow-dirty" build_bundle
fi
[[ -f "$bundle" ]] || fail "no bundle at $bundle"
[[ "$(basename "$bundle")" =~ ^emma-backend-(.+)-vps\.tar$ ]] || fail "$bundle is not a VPS bundle"
tag1=${BASH_REMATCH[1]}
if ! docker image inspect "emma-backend:$tag1" >/dev/null 2>&1 || [[ -f "$out/built-bundle" ]]; then
  echo "$tag1" >>"$out/tags"
  # The first deploy should load the image from the bundle, as on a fresh server.
  if docker image inspect "emma-backend:$tag1" >/dev/null 2>&1; then docker image rm "emma-backend:$tag1" >/dev/null; fi
fi
bundle_mb=$(awk -v b="$(wc -c <"$bundle")" 'BEGIN { printf "%.1f", b / 1048576 }')
log "Bundle: $bundle ($bundle_mb MB), tag $tag1"

timed "vps: start Ubuntu 24.04 with sshd and the Docker CLI" start_vps
timed "init: upload, unpack, emma.sh init --answers" init_store
timed "deploy 1: npm run deploy (first deploy, scp + ssh)" deploy_bundle "$bundle"
check_through_caddy "after the first deploy"
check_exposure
check_state "$tag1" ""
if $uat; then
  timed "uat: Paystack, Resend, Hubtel and Cloudinary stand-ins" start_uat_stubs
  timed "uat: demo store seeded (scripts/release/uat-seed.sh)" seed_demo_store
  check_through_caddy "after the seed"
  log ""
  log "UAT environment ready: https://localhost:$https_port (Caddy, internal CA), messages http://127.0.0.1:18090/{emails,sms}"
  log "Sign-in details: $uat_dir/demo-accounts.md; remove with: bash scripts/release/drill.sh --cleanup"
  exit 0
fi
timed "owner: emma.sh owner" create_owner
timed "backup: emma.sh backup" take_backup
log "  dump: $dump"
sql_on_vps <<<"CREATE TABLE drill_after_backup (id int);" >/dev/null
timed "restore: emma.sh restore (timed)" restore_backup
check_restore
check_through_caddy "after the restore"
timed "release 2: the same image as a second tag" make_second_bundle
timed "deploy 2: npm run deploy (update to the second tag)" deploy_bundle "$bundle2"
check_through_caddy "after the update"
check_state "$tag2" "$tag1"
on_vps "ls $store/backups" | grep -q -- "-predeploy-$tag2\.dump$" || fail "no predeploy-$tag2 dump in backups/"
log "  the update took a predeploy-$tag2 dump first"
timed "rollback: emma.sh rollback" on_vps "$store/emma.sh rollback"
check_through_caddy "after the rollback"
check_state "$tag1" "$tag2"
on_vps "$store/emma.sh status" | tee -a "$report"

log ""
log "Bundle size: $bundle_mb MB"
log "RESULT: PASS (report: $report, full output: $full_log)"
