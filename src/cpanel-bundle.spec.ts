import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  ALMA_IMAGES,
  BUNDLE_CONTENTS,
  bundleName,
  bundlePackageJson,
  bundleReadme,
  cpanelBuildArgs,
  cpanelEnvTemplate,
  GENERATED_SECRET_KEYS,
  HOST_FILES,
  HOST_SCRIPT_KEYS,
  NODE_BUILD,
  parseCpanelReleaseArgs,
  PRISMA_ENGINE_TARGETS,
  releaseJson,
} from '../scripts/release/cpanel-bundle';
import { envValidationSchema } from './config/env.validation';

const HOST_DIR = resolve(__dirname, '..', 'deploy', 'cpanel');
const HOST_SCRIPT = readFileSync(join(HOST_DIR, 'emma.sh'), 'utf8');
// Read by the process before the app's config: libuv (size-threadpool.ts) and Node.
const PROCESS_KEYS = ['UV_THREADPOOL_SIZE'];

/** The template's KEY=value lines, and the optional `# KEY=` ones. */
function templateKeys(template: string): { active: Map<string, string>; optional: string[] } {
  const active = new Map<string, string>();
  const optional: string[] = [];
  for (const line of template.split('\n')) {
    const set = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (set) active.set(set[1], set[2]);
    const commented = /^# ([A-Z][A-Z0-9_]*)=/.exec(line);
    if (commented) optional.push(commented[1]);
  }
  return { active, optional };
}

/** A bash array of the host script, e.g. readonly generated_secrets=(A B C). */
function scriptArray(name: string): string[] {
  const match = new RegExp(`readonly ${name}=\\(([^)]*)\\)`).exec(HOST_SCRIPT);
  if (!match) throw new Error(`deploy/cpanel/emma.sh has no ${name} array`);
  return match[1].split(/\s+/).filter((word) => word !== '');
}

const validate = (env: Record<string, string>) =>
  envValidationSchema.validate(env, { allowUnknown: true, abortEarly: false }).error?.details ?? [];

const hex = () => randomBytes(32).toString('hex');

const HOST_VALUES: Record<string, string> = {
  API_URL: 'https://api.shop.example.com',
  JWT_TOKEN_ISSUER: 'https://api.shop.example.com',
  JWT_TOKEN_AUDIENCE: 'https://api.shop.example.com',
  DATABASE_URL: 'mysql://shop_user:secret-pass@localhost:3306/shop_store?connectionLimit=5',
  FRONTEND_URL: 'https://shop.example.com',
  ALLOWED_ORIGINS: 'https://shop.example.com',
  RESEND_API_KEY: `re_${hex().slice(0, 24)}`,
  RESEND_FROM_EMAIL: 'orders@shop.example.com',
  CLOUDINARY_CLOUD_NAME: 'shop-cloud',
  CLOUDINARY_API_KEY: '412345678901234',
  CLOUDINARY_API_SECRET: hex().slice(0, 27),
  GOOGLE_CLIENT_ID: '123-abc.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: hex().slice(0, 24),
  FACEBOOK_APP_ID: '1234567890123',
  FACEBOOK_APP_SECRET: hex().slice(0, 32),
};

describe('cPanel release (scripts/release/cpanel-bundle.ts)', () => {
  describe('arguments', () => {
    it('builds on AlmaLinux 8 from a clean tree by default', () => {
      expect(parseCpanelReleaseArgs([])).toEqual({ alma: '8', allowDirty: false });
    });

    it('takes --alma 9 and --allow-dirty', () => {
      expect(parseCpanelReleaseArgs(['--alma', '9', '--allow-dirty'])).toEqual({ alma: '9', allowDirty: true });
    });

    it('refuses another AlmaLinux release or an unknown option', () => {
      expect(() => parseCpanelReleaseArgs(['--alma', '7'])).toThrow('--alma must be 8 or 9, got "7"');
      expect(() => parseCpanelReleaseArgs(['--alma', 'toString'])).toThrow('--alma must be 8 or 9');
      expect(() => parseCpanelReleaseArgs(['--platform', 'linux/arm64'])).toThrow(/Unknown option '--platform'/);
    });
  });

  describe('the build', () => {
    const args = cpanelBuildArgs({
      name: bundleName('20270101-1200-abc1234'),
      alma: '9',
      dockerfile: 'scripts/release/cpanel.Dockerfile',
      filesDir: 'release/files',
      outputDir: 'release/out',
    });

    it('pins the base image, Node with its checksum and both schema engines, and exports only the zip', () => {
      expect(args.slice(0, 3)).toEqual(['build', '--platform', 'linux/amd64']);
      expect(args).toEqual(
        expect.arrayContaining([
          `ALMA_IMAGE=${ALMA_IMAGES['9']}`,
          `NODE_VERSION=${NODE_BUILD.version}`,
          `NODE_SHA256=${NODE_BUILD.sha256}`,
          'PRISMA_ENGINE_TARGETS=rhel-openssl-1.1.x,rhel-openssl-3.0.x',
          'BUNDLE=emma-backend-20270101-1200-abc1234-cpanel',
          `BUNDLE_CONTENTS=${BUNDLE_CONTENTS.join(' ')}`,
          'bundle-files=release/files',
          'type=local,dest=release/out',
        ]),
      );
      expect(args[args.length - 1]).toBe('.');
      expect(NODE_BUILD.sha256).toMatch(/^[0-9a-f]{64}$/);
      for (const image of Object.values(ALMA_IMAGES)) expect(image).toMatch(/^almalinux:\d+\.\d+-\d{8}$/);
      expect(PRISMA_ENGINE_TARGETS).toEqual(['rhel-openssl-1.1.x', 'rhel-openssl-3.0.x']);
    });
  });

  describe('file lists', () => {
    it('holds the host files of deploy/cpanel, with LF line endings', () => {
      for (const file of HOST_FILES) {
        expect(existsSync(join(HOST_DIR, file))).toBe(true);
        expect(readFileSync(join(HOST_DIR, file), 'utf8')).not.toContain('\r\n');
      }
      expect(BUNDLE_CONTENTS).toEqual(expect.arrayContaining([...HOST_FILES]));
    });

    it('lists its contents sorted as the build compares them, with nothing a host must not get', () => {
      expect(BUNDLE_CONTENTS).toEqual([...BUNDLE_CONTENTS].sort());
      for (const forbidden of ['.env', 'src', 'test', 'tmp', 'scripts', 'prisma.config.ts', 'package-lock.json']) {
        expect(BUNDLE_CONTENTS).not.toContain(forbidden);
      }
    });

    it('holds every file emma.sh checks before a deploy', () => {
      const topLevel = new Set(scriptArray('bundle_files').map((file) => file.split('/')[0]));
      for (const entry of topLevel) expect(BUNDLE_CONTENTS).toContain(entry);
    });
  });

  describe('env template', () => {
    const template = cpanelEnvTemplate();
    const { active, optional } = templateKeys(template);
    const known = Object.keys(envValidationSchema.describe().keys as object);

    it('names only variables the app, libuv or emma.sh reads', () => {
      for (const key of [...active.keys(), ...optional]) {
        expect([key, [...known, ...PROCESS_KEYS, ...HOST_SCRIPT_KEYS].includes(key)]).toEqual([key, true]);
      }
    });

    it('fixes what cPanel needs: production, one process, no Redis, no metrics listener', () => {
      expect(Object.fromEntries([...active].filter(([, value]) => value !== ''))).toEqual({
        NODE_ENV: 'production',
        ROLE: 'all',
        STATE_BACKEND: 'database',
        METRICS_ENABLED: 'false',
        UV_THREADPOOL_SIZE: '4',
        TRUST_PROXY: 'loopback',
      });
    });

    it('holds every variable the app requires in production without Redis', () => {
      const required = validate({ NODE_ENV: 'production', STATE_BACKEND: 'database' })
        .filter((detail) => detail.type === 'any.required')
        .map((detail) => String(detail.path[0]));
      expect(required.length).toBeGreaterThan(10);
      for (const key of required) expect([key, active.has(key)]).toEqual([key, true]);
    });

    it('leaves blank the secrets emma.sh init generates, the same list as emma.sh', () => {
      expect(scriptArray('generated_secrets')).toEqual([...GENERATED_SECRET_KEYS]);
      for (const key of GENERATED_SECRET_KEYS) expect([key, active.get(key)]).toEqual([key, '']);
    });

    it('starts the app once generated and filled in, and names each value still empty', () => {
      const env = Object.fromEntries(active);
      for (const key of GENERATED_SECRET_KEYS) env[key] = hex();
      const blanks = [...active.keys()].filter((key) => env[key] === '');
      expect(blanks.sort()).toEqual(Object.keys(HOST_VALUES).sort());

      const refused = validate(env).map((detail) => String(detail.path[0]));
      for (const key of blanks.filter((blank) => !(HOST_SCRIPT_KEYS as readonly string[]).includes(blank))) {
        expect(refused).toContain(key);
      }
      expect(validate({ ...env, ...HOST_VALUES })).toEqual([]);
    });
  });

  describe('package.json, RELEASE.json and README', () => {
    it('marks the bundle CommonJS for Passenger, with no dependencies to install', () => {
      const pkg = JSON.parse(
        bundlePackageJson({ name: 'emma-commerce-backend', version: '0.0.1', license: 'UNLICENSED' }, 'abc'),
      );
      expect(pkg).toEqual({
        name: 'emma-commerce-backend',
        version: '0.0.1',
        description: 'Emma Commerce backend, cPanel release abc',
        private: true,
        license: 'UNLICENSED',
        type: 'commonjs',
        engines: { node: '>=24' },
      });
    });

    it('records the release, its base image and Node', () => {
      const release = JSON.parse(
        releaseJson({ tag: 't1', commit: 'c0ffee', dirty: false, createdAt: '2027-01-01T12:00:00.000Z', alma: '8' }),
      );
      expect(release).toEqual({
        tag: 't1',
        commit: 'c0ffee',
        dirty: false,
        createdAt: '2027-01-01T12:00:00.000Z',
        target: 'cpanel',
        baseImage: ALMA_IMAGES['8'],
        node: NODE_BUILD.version,
        platform: 'linux/amd64',
        prismaEngines: ['rhel-openssl-1.1.x', 'rhel-openssl-3.0.x'],
      });
    });

    it('says how to unpack, deploy and run each host command', () => {
      const readme = bundleReadme('t1', '8');
      for (const text of [
        'unzip -q emma-backend-t1-cpanel.zip',
        'bash emma-backend-t1-cpanel/emma.sh init',
        'bash emma-backend-t1-cpanel/emma.sh deploy',
        'migrate deploy --config prisma.mysql.config.ts',
        'node dist/prisma/mysql/install-guards.js',
        'node dist/prisma/mysql/drift-check.js',
        'node dist/owner-bootstrap/bootstrap-owner.js',
        'docs/runbooks/deploy-cpanel.md',
      ]) {
        expect(readme).toContain(text);
      }
    });
  });
});
