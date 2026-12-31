import { parseArgs } from 'node:util';

// What `npm run release -- cpanel` builds (ADR-0019 rule 5, P12-C.4), as data: the arguments, the build's inputs, the
// zip's layout and the text files that go into it. Pure; scripts/release/cpanel.ts runs the build.
//
// The zip is extracted with cPanel's File Manager straight into the Node.js application root:
//   app.js                  Passenger's startup file: starts releases/<this bundle>/app.js
//   package.json            "type": "commonjs" for app.js
//   releases/<bundle>/      the release, with its own node_modules (the Node.js Selector's node_modules link is left alone)
//   tmp/restart.txt         last: Passenger restarts the application at the next request once the rest is in place
// Extracting another zip the same way switches to it, and an older one's folder stays for a rollback.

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

/** Files of deploy/cpanel/ a release folder holds as they are. */
export const HOST_FILES = ['app.js', 'check-host.sh'] as const;

/** What a release folder holds, and nothing else (no .env, sources, tests or dev dependencies). */
export const RELEASE_CONTENTS = [
  ...HOST_FILES,
  'README.txt',
  'RELEASE.json',
  'dist',
  'node_modules',
  'package.json',
  'prisma',
  'prisma.mysql.config.ts',
].sort();

/** What the zip's top level holds. */
export const ZIP_ROOT = ['app.js', 'package.json', 'releases', 'tmp'] as const;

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
  /** The text files written for the bundle: root/ for the zip's top level, release/ for the release folder. */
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
    ...arg('RELEASE_CONTENTS', RELEASE_CONTENTS.join(' ')),
    '--output',
    `type=local,dest=${build.outputDir}`,
    '.',
  ];
}

/** Passenger's startup file in the application root: starts this release, so extracting a zip switches to it. */
export function rootAppJs(name: string): string {
  return `'use strict';

// Passenger's startup file (Setup Node.js App: Application startup file app.js), from the zip of release ${name}.
// Extracting a release's zip over the application root replaces this file, which is how the application switches to
// that release; the older release folders stay in releases/ for a rollback until deleted in File Manager.
require('./releases/${name}/app.js');
`;
}

export interface PackageSource {
  name: string;
  version: string;
  license?: string;
}

/**
 * A package.json: it marks the .js files beside it CommonJS (Passenger loads app.js with require()), so no package.json
 * further up can change that. No dependencies: node_modules ships built, and Run NPM Install has nothing to install.
 */
export function bundlePackageJson(source: PackageSource, description: string): string {
  const pkg = {
    name: source.name,
    version: source.version,
    description,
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

export function bundleReadme(tag: string, alma: AlmaRelease): string {
  const name = bundleName(tag);
  return `Emma Commerce backend: a release for cPanel shared hosting (${tag})

Extract the zip with cPanel's File Manager into the Node.js application's root (Setup Node.js App: Node 24,
Application mode Production, startup file app.js). It holds app.js (Passenger's startup file), package.json,
releases/${name}/ (this folder) and tmp/restart.txt, which restarts the application at its next request.

At its first start the application writes .env in the application root and answers 503 with the reason until it is
set up: fill in the empty values of .env (File Manager: Edit; the database comes from MySQL Databases), restart the
application in Setup Node.js App, and it makes its secrets, checks the database, applies the migrations, installs the
guard triggers where the host allows and creates the first Owner from OWNER_EMAIL, OWNER_NAME and OWNER_PASSWORD.
Updates: extract the next release's zip the same way (the database is backed up into backups/ before its migrations).
Rollback: extract the previous release's zip again.

This folder
  app.js                  starts the application: one process (ROLE=all), no metrics, the database for jobs and state
  dist/                   the application, built for MySQL and MariaDB on AlmaLinux ${alma}
  node_modules/           production packages for Linux x86-64, with the Prisma CLI for the migrations
  prisma/mysql/           schema, migrations, guard triggers (guards.sql), the drift check's list (emulation.json)
  prisma.mysql.config.ts  the Prisma CLI's settings for the migrations
  check-host.sh           optional, for hosts with a shell: a read-only check of the host
  RELEASE.json            tag, commit, build time (UTC), base image, Node version, size unpacked

Every step, updates, rollback, backups and logs: docs/runbooks/deploy-cpanel.md in the backend repository.
`;
}
