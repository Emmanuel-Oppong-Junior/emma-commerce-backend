#!/usr/bin/env bash
# Runs the e2e suite in Linux (node:24) against a local e2e database container and emma-e2e-redis (6380).
# Usage, from the repo root or a worktree:
#   [E2E_DB=postgres|mysql84|mariadb1011] [E2E_STATE=redis|database] \
#     bash scripts/e2e/run.sh <database ending in _test> <redis db 0-15> [jest filters...]
# E2E_DB picks the database (ADR-0018): postgres (default) runs on emma-e2e-pg (5433) with the PostgreSQL client and
# migrations; mysql84 and mariadb1011 run on emma-e2e-mysql84 (3307) and emma-e2e-mariadb1011 (3308), started here when
# missing, with the MySQL client, prisma/mysql/migrations, the guard triggers of prisma/mysql/guards.sql (installed as
# root, which MySQL 8.4 needs with its binary log on; E2E_GUARDS=none leaves them out, and the specs probing them skip),
# the MySQL drift check and STATE_BACKEND=database. The runner reaches every database and Redis over the emma-e2e
# network: a round trip through Docker Desktop's published ports cost about 3 ms against 0.4 ms there, and 38 ms once
# its port forwarding had slowed down (2026-12-30), which timed PostgreSQL specs out.
# E2E_STATE picks STATE_BACKEND on PostgreSQL (ADR-0019 rule 4): redis (default), or database, the cPanel mode (jobs,
# shared state and rate limits in the database, caches in memory). MySQL always runs with database. With database the
# test env names no Redis (the <redis db> argument is then unused), so no spec can reach one.
# The database is recreated and, with Redis, the Redis DB flushed first. node_modules comes from a runner image built
# once per package-lock.json, so a run skips `npm ci`. Full output goes to tmp/e2e-<database>.txt (postgres),
# tmp/e2e-database-<database>.txt (postgres with E2E_STATE=database) or tmp/e2e-<E2E_DB>-<database>.txt.
set -euo pipefail

db="${1:?database name ending in _test}"
redis_db="${2:?Redis DB index 0-15}"
shift 2
dialect="${E2E_DB:-postgres}"
guards="${E2E_GUARDS:-install}"
[[ "$guards" =~ ^(install|none)$ ]] || { echo "E2E_GUARDS must be install or none, got '$guards'" >&2; exit 1; }
state="${E2E_STATE:-}"
[[ "$db" =~ ^[a-z0-9_]+_test$ ]] || { echo "Database name must match [a-z0-9_]+_test, got '$db'" >&2; exit 1; }
[[ "$redis_db" =~ ^([0-9]|1[0-5])$ ]] || { echo "Redis DB must be 0-15, got '$redis_db'" >&2; exit 1; }
case "$dialect:$state" in
  postgres:) state=redis ;;
  postgres:redis | postgres:database | *:database) ;;
  *:) state=database ;;
  *) echo "E2E_STATE must be redis or database (MySQL runs only with database), got '$state'" >&2; exit 1 ;;
esac

cd "$(git rev-parse --show-toplevel)"
image="emma-e2e-runner:$(sha256sum package-lock.json | cut -c1-12)"
if ! docker image inspect "$image" >/dev/null 2>&1; then
  echo "Building $image (package-lock.json changed)"
  tar -cf - package.json package-lock.json -C scripts/e2e Dockerfile | docker build -q -t "$image" - >/dev/null
fi

join_e2e_network() {
  docker network inspect emma-e2e >/dev/null 2>&1 || docker network create emma-e2e >/dev/null
  docker inspect -f '{{range $net, $_ := .NetworkSettings.Networks}}{{$net}} {{end}}' "$1" | grep -qw emma-e2e ||
    docker network connect emma-e2e "$1"
}

# Throwaway local credentials, like emma-e2e-pg's. Server default utf8mb4_bin, as the MySQL migrations expect. Commits
# reach the disk once a second, not with an fsync each: throwaway data, and fsync is slow on Docker's disk.
start_mysql() {
  local name=$1 port=$2 server=$3 client=$4 env=$5
  docker network inspect emma-e2e >/dev/null 2>&1 || docker network create emma-e2e >/dev/null
  if [ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null)" != true ]; then
    if docker inspect "$name" >/dev/null 2>&1; then
      docker start "$name" >/dev/null
    else
      echo "Starting $name ($server on port $port)"
      docker run -d --name "$name" --network emma-e2e -p "$port:3306" \
        -e "${env}_ROOT_PASSWORD=e2e" -e "${env}_USER=e2e" -e "${env}_PASSWORD=e2e" "$server" \
        --character-set-server=utf8mb4 --collation-server=utf8mb4_bin --innodb-flush-log-at-trx-commit=2 --sync-binlog=0 \
        >/dev/null
    fi
  fi
  join_e2e_network "$name"
  # Over TCP: the image's first-start setup runs a server without networking, then restarts it.
  for _ in $(seq 90); do
    docker exec -e MYSQL_PWD=e2e "$name" "$client" -h127.0.0.1 -uroot -e 'SELECT 1' >/dev/null 2>&1 && break
    sleep 2
  done
  docker exec -e MYSQL_PWD=e2e "$name" "$client" -h127.0.0.1 -uroot \
    -e "DROP DATABASE IF EXISTS $db; CREATE DATABASE $db; GRANT ALL ON $db.* TO 'e2e'@'%';"
}

guards_url=
case "$dialect" in
  postgres)
    join_e2e_network emma-e2e-pg
    docker exec emma-e2e-pg psql -U e2e -d postgres -qc "DROP DATABASE IF EXISTS $db" -c "CREATE DATABASE $db" 2>&1 | grep -v NOTICE || true
    url="postgresql://e2e:e2e@emma-e2e-pg:5432/$db"
    if [ "$state" = database ]; then out="tmp/e2e-database-$db.txt"; else out="tmp/e2e-$db.txt"; fi
    ;;
  mysql84)
    start_mysql emma-e2e-mysql84 3307 mysql:8.4 mysql MYSQL
    # MySQL 8 signs in with caching_sha2_password, which over plain TCP needs the server's public key
    url="mysql://e2e:e2e@emma-e2e-mysql84:3306/$db?allowPublicKeyRetrieval=true"
    guards_url="mysql://root:e2e@emma-e2e-mysql84:3306/$db?allowPublicKeyRetrieval=true"
    out="tmp/e2e-$dialect-$db.txt"
    ;;
  mariadb1011)
    start_mysql emma-e2e-mariadb1011 3308 mariadb:10.11 mariadb MARIADB
    url="mysql://e2e:e2e@emma-e2e-mariadb1011:3306/$db"
    guards_url="mysql://root:e2e@emma-e2e-mariadb1011:3306/$db"
    out="tmp/e2e-$dialect-$db.txt"
    ;;
  *)
    echo "E2E_DB must be postgres, mysql84 or mariadb1011, got '$dialect'" >&2
    exit 1
    ;;
esac
if [ "$state" = redis ]; then
  join_e2e_network emma-e2e-redis
  docker exec emma-e2e-redis redis-cli -n "$redis_db" FLUSHDB >/dev/null
fi
[ "$guards" = install ] || guards_url=

mkdir -p tmp
set +e
tar -cf - --exclude=node_modules --exclude=.git --exclude=dist --exclude=tmp --exclude=logs --exclude=.claude \
  --exclude='.env*' --exclude=src/generated . |
  MSYS_NO_PATHCONV=1 docker run -i --rm --network emma-e2e \
    -e D="$dialect" -e S="$state" -e U="$url" -e G="$guards_url" -e R="redis://emma-e2e-redis:6379/$redis_db" \
    "$image" sh -c '
      tar -x -C /app &&
      if [ "$D" = postgres ]; then
        npx prisma generate >/dev/null &&
        node scripts/write-test-env.js "$U" "$R" "$S" >/dev/null &&
        DATABASE_URL="$U" npx prisma migrate deploy 2>&1 | tail -1 | sed "s/^/migrate: /" &&
        (DATABASE_URL="$U" npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code >/dev/null 2>&1; echo "drift exit $?")
      else
        npm run -s generate:mysql >/dev/null &&
        node scripts/write-test-env.js "$U" "$R" database >/dev/null &&
        DATABASE_URL="$U" npx prisma migrate deploy --config prisma.mysql.config.ts 2>&1 | tail -1 | sed "s/^/migrate: /" &&
        if [ -n "$G" ]; then
          DATABASE_URL="$G" npm run -s guards:mysql >/tmp/guards.txt 2>&1; installed=$?; sed "s/^/guards: /" /tmp/guards.txt
          [ "$installed" -eq 0 ]
        else
          echo "guards: left out (E2E_GUARDS=none)"
        fi &&
        (DATABASE_URL="$U" npm run -s drift:mysql >/tmp/drift.txt 2>&1; echo "drift exit $?"; grep "^drift: \|^guards: " /tmp/drift.txt || true)
      fi &&
      npm run test:e2e -- "$@" 2>&1' sh "$@" >"$out" 2>&1
status=$?
set -e
grep -E '^migrate: |^guards: |^drift|^Tests:' "$out" || tail -20 "$out"
grep -E '^FAIL|● ' "$out" | head -20 || true
exit $status
