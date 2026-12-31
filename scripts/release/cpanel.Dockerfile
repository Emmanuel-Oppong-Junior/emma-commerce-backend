# The cPanel bundle (ADR-0019 rule 5, P12-C.4), built by `npm run release -- cpanel` (scripts/release/cpanel.ts), which
# passes every argument and the bundle-files context: root/ (app.js, package.json) for the zip's top level, release/
# (host files, README, package.json, RELEASE.json) for the release folder. AlmaLinux stands in for CloudLinux, so
# bcrypt, sharp and Prisma's schema engine are the ones a host runs. The build exports one zip with --output; no image
# is kept. Its build context is what cpanel.Dockerfile.dockerignore lets through.
ARG ALMA_IMAGE

FROM ${ALMA_IMAGE} AS node
ARG NODE_VERSION
ARG NODE_SHA256
# Compilers for a native module without a prebuilt binary for this glibc (node-gyp); zip for the bundle. From
# AlmaLinux's own repository rather than its mirror list, whose mirrors served 0.3 MB/s here (2026-12-31); dnf checks
# the packages against AlmaLinux's key either way.
RUN sed -i -e 's/^mirrorlist=/#mirrorlist=/' -e 's/^# *baseurl=/baseurl=/' /etc/yum.repos.d/almalinux*.repo \
  && dnf install -y --setopt=install_weak_deps=False --nodocs xz tar gzip zip findutils python3 make gcc-c++ \
  && dnf clean all
RUN curl -fsSLo /tmp/node.tar.xz "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz" \
  && echo "${NODE_SHA256}  /tmp/node.tar.xz" | sha256sum -c - \
  && tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 --no-same-owner \
  && rm /tmp/node.tar.xz \
  && node --version

FROM node AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json nest-cli.json prisma.mysql.config.ts ./
COPY prisma/mysql ./prisma/mysql
COPY src ./src
# The MySQL client (ADR-0018 §3), then the build; declarations, source maps and the build info are no use on a host.
RUN npm run generate:mysql \
  && npm run build \
  && find dist \( -name '*.d.ts' -o -name '*.map' -o -name '*.tsbuildinfo' \) -delete

FROM node AS modules
WORKDIR /bundle
COPY package.json package-lock.json ./
ARG PRISMA_ENGINE_TARGETS
# Production packages and the locked Prisma CLI for the host's migrations, with a schema engine for each OpenSSL
# CloudLinux ships. The CLI is a devDependency, but also an optional peer of @prisma/client, so --omit=dev keeps it and
# @prisma/engines downloads the engines during npm ci; the install after it only makes sure the CLI is there. The
# download fails silently, hence the checks. bcrypt and sharp must load on this glibc. Source maps, type declarations
# and READMEs (licences kept) are never loaded: about half the files, which count against a shared host's inode quota.
ENV PRISMA_CLI_BINARY_TARGETS=${PRISMA_ENGINE_TARGETS}
RUN npm ci --omit=dev --no-audit --no-fund \
  && npm install --no-save --omit=dev --no-audit --no-fund \
    "prisma@$(node -p "require('./package-lock.json').packages['node_modules/prisma'].version")" \
  && test -f node_modules/prisma/build/index.js \
  && for target in $(echo "${PRISMA_ENGINE_TARGETS}" | tr ',' ' '); do \
    test -x "node_modules/@prisma/engines/schema-engine-${target}" \
      || { echo "missing the Prisma schema engine for ${target}" >&2; exit 1; }; \
  done \
  && find node_modules -type f \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' \
    -o \( -iname '*.md' ! -iname 'licen[cs]e*' ! -iname 'notice*' ! -iname 'copying*' \) \) -delete \
  && node -e "require('bcrypt').hashSync('bundle', 4); require('sharp')" \
  && npm cache clean --force

FROM node AS bundle
ARG BUNDLE
ARG RELEASE_CONTENTS
WORKDIR /out/zip
COPY --from=bundle-files root/ ./
COPY --from=bundle-files release/ ./releases/${BUNDLE}/
COPY --from=build /src/dist ./releases/${BUNDLE}/dist
COPY --from=modules /bundle/node_modules ./releases/${BUNDLE}/node_modules
COPY prisma.mysql.config.ts ./releases/${BUNDLE}/
COPY prisma/mysql/schema.prisma prisma/mysql/guards.sql prisma/mysql/emulation.json ./releases/${BUNDLE}/prisma/mysql/
COPY prisma/mysql/migrations ./releases/${BUNDLE}/prisma/mysql/migrations
# Exactly the planned contents (scripts/release/cpanel-bundle.ts); the files copied from the Windows checkout 644
# (check-host.sh 755) and nothing writable by group or others (a recursive chmod would copy every layer's file up); the
# size unpacked in RELEASE.json. The zip lists the release first, then app.js and package.json, and tmp/restart.txt last:
# File Manager extracts in that order, so Passenger restarts into a complete release, and a cut-off extraction leaves the
# previous app.js starting the previous release.
RUN set -eu; \
  release="releases/${BUNDLE}"; \
  contents="$(ls -A "$release" | sort | tr '\n' ' ')"; \
  if [ "$contents" != "${RELEASE_CONTENTS} " ]; then \
    echo "the release holds: $contents; planned: ${RELEASE_CONTENTS}" >&2; exit 1; \
  fi; \
  if [ "$(ls -A | sort | tr '\n' ' ')" != "app.js package.json releases " ]; then \
    echo "the zip's top level holds: $(ls -A | tr '\n' ' ')" >&2; exit 1; \
  fi; \
  chmod -R u=rwX,go=rX "$release/prisma"; \
  chmod 644 app.js package.json "$release/README.txt" "$release/RELEASE.json" "$release/app.js" \
    "$release/package.json" "$release/prisma.mysql.config.ts"; \
  chmod 755 releases "$release" "$release/check-host.sh"; \
  writable="$(find . -perm /022 ! -type l -print -quit)"; \
  if [ -n "$writable" ]; then echo "writable by group or others: $writable" >&2; exit 1; fi; \
  node -e " \
    const fs = require('node:fs'); \
    const file = 'releases/${BUNDLE}/RELEASE.json'; \
    const release = JSON.parse(fs.readFileSync(file, 'utf8')); \
    const [files, kilobytes] = require('node:child_process') \
      .execSync('find releases -type f | wc -l; du -sk releases', { encoding: 'utf8' }).trim().split(/\s+/); \
    release.unpacked = { files: Number(files), megabytes: Math.round(Number(kilobytes) / 1024) }; \
    fs.writeFileSync(file, JSON.stringify(release, null, 2) + '\n');"; \
  mkdir -m 755 tmp; \
  touch tmp/restart.txt; \
  chmod 644 tmp/restart.txt; \
  zip -q -r -y -X "../${BUNDLE}.zip" releases; \
  zip -q -X "../${BUNDLE}.zip" package.json app.js; \
  zip -q -X "../${BUNDLE}.zip" tmp/restart.txt

FROM scratch
ARG BUNDLE
COPY --from=bundle /out/${BUNDLE}.zip /
