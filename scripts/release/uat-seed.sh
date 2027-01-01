#!/usr/bin/env bash
# Seeds the electronics demo store (prisma/seeders/demo-electronics.ts) into a UAT environment's empty, migrated
# database, from the e2e runner image (Linux node_modules) joined to that environment's Docker network. Called by the
# drills' --uat mode; the store's own image has no seeders. The sign-in details land in <out dir>/demo-accounts.md.
#
# Usage: UAT_DATABASE_URL=... UAT_MFA_ENCRYPTION_KEY=... bash scripts/release/uat-seed.sh <network> <postgres|mysql> <out dir>
set -euo pipefail

network=${1:?network}
dialect=${2:?postgres or mysql}
out_dir=${3:?out dir}
: "${UAT_DATABASE_URL:?}" "${UAT_MFA_ENCRYPTION_KEY:?}"

cd "$(git rev-parse --show-toplevel)"
image="emma-e2e-runner:$(sha256sum package-lock.json | cut -c1-12)"
if ! docker image inspect "$image" >/dev/null 2>&1; then
  tar -cf - package.json package-lock.json -C scripts/e2e Dockerfile | docker build -q -t "$image" - >/dev/null
fi
mkdir -p "$out_dir"
host_out=$(cd "$out_dir" && { pwd -W 2>/dev/null || pwd; })

# The seeder refuses NODE_ENV=production for its own process; the store it writes into stays in production mode.
tar -cf - --exclude=node_modules --exclude=.git --exclude=dist --exclude=tmp --exclude=logs --exclude=.claude \
  --exclude='.env*' --exclude=src/generated --exclude=release . |
  MSYS_NO_PATHCONV=1 docker run -i --rm --network "$network" -v "$host_out:/out" \
    -e D="$dialect" -e DATABASE_URL="$UAT_DATABASE_URL" -e MFA_ENCRYPTION_KEY="$UAT_MFA_ENCRYPTION_KEY" \
    -e NODE_ENV=development "$image" sh -c '
      tar -x -C /app &&
      if [ "$D" = postgres ]; then npx prisma generate >/dev/null; else npm run -s generate:mysql >/dev/null; fi &&
      npm run -s seed:demo &&
      cp tmp/demo-accounts.md /out/demo-accounts.md'
