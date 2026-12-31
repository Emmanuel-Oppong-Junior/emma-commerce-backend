import { parseArgs } from 'node:util';

// What `npm run release -- cpanel` builds (ADR-0019 rule 5), as data: the arguments, the build's inputs, the zip's
// contents and the text files that go into it. Pure; scripts/release/cpanel.ts runs the build.

/** AlmaLinux stands in for CloudLinux. Dated tags, so a rebuild starts from the same base image. */
export const ALMA_IMAGES = {
  '8': 'almalinux:8.10-20261114',
  '9': 'almalinux:9.9-20261116',
} as const;

export type AlmaRelease = keyof typeof ALMA_IMAGES;

/** Node from nodejs.org: the SHA-256 that release's SHASUMS256.txt lists for node-v<version>-linux-x64.tar.xz. */
export const NODE_BUILD = {
  version: '24.24.0',
  sha256: 'e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17',
} as const;

/** Prisma schema engines (migrations) in the bundle: CloudLinux 8 has OpenSSL 1.1, 9 and 10 OpenSSL 3. */
export const PRISMA_ENGINE_TARGETS = ['rhel-openssl-1.1.x', 'rhel-openssl-3.0.x'] as const;

/** Files of deploy/cpanel/ the bundle holds as they are. */
export const HOST_FILES = ['app.js', 'emma.sh', 'check-host.sh'] as const;

/** Everything the bundle's top directory holds: no .env, sources, tests, dev dependencies or tmp/. */
export const BUNDLE_CONTENTS = [
  ...HOST_FILES,
  'README.txt',
  'RELEASE.json',
  'dist',
  'env.template',
  'node_modules',
  'package.json',
  'prisma',
  'prisma.mysql.config.ts',
].sort();

/** The secrets `emma.sh init` generates into .env (deploy/cpanel/emma.sh lists the same). */
export const GENERATED_SECRET_KEYS = [
  'JWT_SECRET',
  'JWT_REFRESH_SECRET',
  'JWT_RESET_SECRET',
  'MFA_ENCRYPTION_KEY',
  'PAYMENT_CONFIG_ENCRYPTION_KEY',
] as const;

/** Keys of the env template the app does not read: emma.sh checks API_URL/health/ready after a restart. */
export const HOST_SCRIPT_KEYS = ['API_URL'] as const;

export interface CpanelReleaseOptions {
  alma: AlmaRelease;
  allowDirty: boolean;
}

export function parseCpanelReleaseArgs(args: string[]): CpanelReleaseOptions {
  const { values } = parseArgs({
    args,
    options: {
      alma: { type: 'string', default: '8' },
      'allow-dirty': { type: 'boolean', default: false },
    },
  });
  if (!(Object.keys(ALMA_IMAGES) as string[]).includes(values.alma)) {
    throw new Error(`--alma must be ${Object.keys(ALMA_IMAGES).join(' or ')}, got "${values.alma}"`);
  }
  return { alma: values.alma as AlmaRelease, allowDirty: values['allow-dirty'] };
}

export function bundleName(tag: string): string {
  return `emma-backend-${tag}-cpanel`;
}

export interface CpanelBuild {
  name: string;
  alma: AlmaRelease;
  dockerfile: string;
  /** The text files written for the bundle (host files, env template, README, package.json, RELEASE.json). */
  filesDir: string;
  outputDir: string;
}

/** `docker build` arguments: the zip is exported to outputDir, and no image is kept. */
export function cpanelBuildArgs(build: CpanelBuild): string[] {
  const arg = (name: string, value: string) => ['--build-arg', `${name}=${value}`];
  return [
    'build',
    '--platform',
    'linux/amd64',
    '--file',
    build.dockerfile,
    '--build-context',
    `bundle-files=${build.filesDir}`,
    ...arg('ALMA_IMAGE', ALMA_IMAGES[build.alma]),
    ...arg('NODE_VERSION', NODE_BUILD.version),
    ...arg('NODE_SHA256', NODE_BUILD.sha256),
    ...arg('PRISMA_ENGINE_TARGETS', PRISMA_ENGINE_TARGETS.join(',')),
    ...arg('BUNDLE', build.name),
    ...arg('BUNDLE_CONTENTS', BUNDLE_CONTENTS.join(' ')),
    '--output',
    `type=local,dest=${build.outputDir}`,
    '.',
  ];
}

export interface PackageSource {
  name: string;
  version: string;
  license?: string;
}

/**
 * The bundle's package.json: it marks the bundle's .js files CommonJS (Passenger loads app.js with require()), so no
 * package.json above the application root can change that. No dependencies: node_modules ships built.
 */
export function bundlePackageJson(source: PackageSource, tag: string): string {
  const pkg = {
    name: source.name,
    version: source.version,
    description: `Emma Commerce backend, cPanel release ${tag}`,
    private: true,
    ...(source.license && { license: source.license }),
    type: 'commonjs',
    engines: { node: `>=${NODE_BUILD.version.split('.')[0]}` },
  };
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

export interface ReleaseFacts {
  tag: string;
  commit: string;
  dirty: boolean;
  createdAt: string;
  alma: AlmaRelease;
}

export function releaseJson(facts: ReleaseFacts): string {
  const release = {
    tag: facts.tag,
    commit: facts.commit,
    dirty: facts.dirty,
    createdAt: facts.createdAt,
    target: 'cpanel',
    baseImage: ALMA_IMAGES[facts.alma],
    node: NODE_BUILD.version,
    platform: 'linux/amd64',
    prismaEngines: [...PRISMA_ENGINE_TARGETS],
  };
  return `${JSON.stringify(release, null, 2)}\n`;
}

/**
 * .env for a cPanel store: every variable the app needs in production, the fixed cPanel values (ADR-0019) and the
 * secrets left blank for `emma.sh init` to generate. Optional variables are commented out: an empty value is invalid.
 */
export function cpanelEnvTemplate(): string {
  return `# Settings of an Emma Commerce store on cPanel, for .env in the Node.js application root (mode 600). emma.sh init
# copies this file to .env and fills in the generated secrets and, given the API URL, API_URL and the two JWT_TOKEN_*.
# One KEY=value per line, no quotes needed. Variables set in Setup Node.js App's environment win over this file.
# Keep a copy of .env off the host, apart from the backups: a restored database is unusable without the same
# MFA_ENCRYPTION_KEY and PAYMENT_CONFIG_ENCRYPTION_KEY. Runbook: docs/runbooks/deploy-cpanel.md.

# Fixed on cPanel (ADR-0019): one process under Passenger (app.js sets ROLE and METRICS_ENABLED itself), no Redis.
NODE_ENV=production
ROLE=all
STATE_BACKEND=database
METRICS_ENABLED=false
# Threads for bcrypt and file work: Node's default of 4 keeps each process within the host's process limit.
UV_THREADPOOL_SIZE=4
# Passenger hands each request to the app as if from 127.0.0.1 and adds the client's address, as the web server saw it,
# as the last X-Forwarded-For entry: trusting the loopback hop makes that the client's address, which every per-IP
# limit keys on. If the Owner's sign-in in the audit log shows the host's or Cloudflare's address instead of yours, see
# the runbook (behind Cloudflare usually 2).
TRUST_PROXY=loopback

# The API's public address, as Setup Node.js App serves it (https://api.example.com, no path). The app does not read
# it: emma.sh checks API_URL/health/ready after each restart.
API_URL=
# Token issuer and audience: the API's address too.
JWT_TOKEN_ISSUER=
JWT_TOKEN_AUDIENCE=

# The database and its user from cPanel → MySQL Databases (the user with ALL PRIVILEGES on the database):
#   mysql://USER:PASSWORD@localhost:3306/DATABASE?connectionLimit=5
# Percent-encode special characters of the password (@ %40, : %3A, / %2F, # %23, ? %3F, % %25). On MySQL 8 add
# &allowPublicKeyRetrieval=true. connectionLimit is per process and Passenger may run several: keep processes x
# connectionLimit + 2 within the user's connection limit (check-host.sh suggests a value).
DATABASE_URL=

# Generated by emma.sh init, 64 hexadecimal characters each, all different. By hand, one per run:
#   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
# Never change MFA_ENCRYPTION_KEY or PAYMENT_CONFIG_ENCRYPTION_KEY once the store runs: data is encrypted with them.
JWT_SECRET=
JWT_REFRESH_SECRET=
JWT_RESET_SECRET=
MFA_ENCRYPTION_KEY=
PAYMENT_CONFIG_ENCRYPTION_KEY=

# The storefront's https address (links in emails and SMS), at most 100 characters.
FRONTEND_URL=
# Browser origins allowed to call the API, comma-separated: the storefront's address.
ALLOWED_ORIGINS=

# Email through Resend: an API key and the sender address of a domain verified there.
RESEND_API_KEY=
RESEND_FROM_EMAIL=

# Image storage (Cloudinary): all three.
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=

# Google and Facebook sign-in. The app requires all four; without that sign-in, any values that are not placeholders.
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
FACEBOOK_APP_ID=
FACEBOOK_APP_SECRET=

# Optional: remove the # to use one. An empty value is refused.
# SMS through Hubtel, all three or none (cash on delivery, guest checkout and delivery codes need SMS):
# HUBTEL_CLIENT_ID=
# HUBTEL_CLIENT_SECRET=
# HUBTEL_SENDER_ID=
# Error tracking (Sentry DSN):
# SENTRY_DSN=
# Paystack's secret key while the store has none set in the admin (setPaystackConfig):
# PAYSTACK_SECRET_KEY=
# error, warn, info (default) or debug:
# LOG_LEVEL=info
`;
}

export function bundleReadme(tag: string, alma: AlmaRelease): string {
  const name = bundleName(tag);
  return `Emma Commerce backend: a release for cPanel shared hosting (${tag})

Contents
  app.js                  Passenger's startup file: loads .env, starts dist/main.js as one process (ROLE=all)
  dist/                   the application, built for MySQL and MariaDB
  node_modules/           production packages for Linux x86-64 built on AlmaLinux ${alma}, with the Prisma CLI
  prisma/mysql/           schema, migrations, guard triggers (guards.sql), the drift check's list (emulation.json)
  prisma.mysql.config.ts  the Prisma CLI's settings for the migrations
  emma.sh                 the host script: init, deploy, restart, rollback, owner, guards, backup, status
  check-host.sh           a read-only check of the host, run once before the first deploy
  env.template            every setting, for .env (emma.sh init generates the secrets)
  RELEASE.json            tag, commit, build time (UTC), base image, Node version, size unpacked

First deploy, in cPanel's Terminal or over SSH, after creating the application in Setup Node.js App (Node 24,
application root ~/emma-api, startup file app.js) and uploading this zip to ~/emma-api/releases/:
  cd ~/emma-api/releases && unzip -q ${name}.zip && rm ${name}.zip
  bash ${name}/check-host.sh
  bash ${name}/emma.sh init https://api.example.com
  (fill in the empty values of ~/emma-api/.env)
  bash ${name}/emma.sh deploy
  ~/emma-api/emma.sh owner
Later releases: unpack the same way, then ~/emma-api/emma.sh deploy releases/<the new directory>.
Then: ~/emma-api/emma.sh status | restart | rollback | backup | guards

What emma.sh runs, from the release directory (its .env links to the application root's):
  node node_modules/prisma/build/index.js migrate deploy --config prisma.mysql.config.ts
  node dist/prisma/mysql/install-guards.js     exit 3: the host refuses triggers; the app still checks every rule
  node dist/prisma/mysql/drift-check.js        exit 2: the database differs from this release's schema
  node dist/owner-bootstrap/bootstrap-owner.js with OWNER_EMAIL, OWNER_NAME and OWNER_PASSWORD in the environment

Every step, and updates, rollback, backups and logs: docs/runbooks/deploy-cpanel.md in the backend repository.
`;
}
