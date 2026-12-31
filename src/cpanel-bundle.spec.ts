import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  ALMA_IMAGES,
  bundleName,
  bundlePackageJson,
  bundleReadme,
  cpanelBuildArgs,
  HOST_FILES,
  NODE_BUILD,
  parseCpanelReleaseArgs,
  PRISMA_ENGINE_TARGETS,
  RELEASE_CONTENTS,
  releaseJson,
  rootAppJs,
  ZIP_ROOT,
} from '../scripts/release/cpanel-bundle';

const HOST_DIR = resolve(__dirname, '..', 'deploy', 'cpanel');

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
          `RELEASE_CONTENTS=${RELEASE_CONTENTS.join(' ')}`,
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

  describe('layout', () => {
    it('holds the host files of deploy/cpanel in each release, with LF line endings', () => {
      for (const file of HOST_FILES) {
        expect(existsSync(join(HOST_DIR, file))).toBe(true);
        expect(readFileSync(join(HOST_DIR, file), 'utf8')).not.toContain('\r\n');
      }
      expect(RELEASE_CONTENTS).toEqual(expect.arrayContaining([...HOST_FILES]));
    });

    it('lists a release folder sorted as the build compares it, with nothing a host must not get', () => {
      expect(RELEASE_CONTENTS).toEqual([...RELEASE_CONTENTS].sort());
      for (const forbidden of ['.env', 'src', 'test', 'tmp', 'scripts', 'prisma.config.ts', 'package-lock.json']) {
        expect(RELEASE_CONTENTS).not.toContain(forbidden);
      }
      expect([...ZIP_ROOT]).toEqual(['app.js', 'package.json', 'releases', 'tmp']);
    });

    it("starts its own release from the application root's app.js, as Passenger's loader requires it", () => {
      const root = mkdtempSync(join(tmpdir(), 'emma-cpanel-root-'));
      try {
        const name = bundleName('t1');
        mkdirSync(join(root, 'releases', name), { recursive: true });
        writeFileSync(join(root, 'releases', name, 'app.js'), "process.stdout.write('started ' + __dirname);");
        writeFileSync(join(root, 'app.js'), rootAppJs(name));
        const output = execFileSync(process.execPath, ['-e', 'require(process.argv[1])', join(root, 'app.js')], {
          cwd: root,
          encoding: 'utf8',
        });
        expect(output).toBe(`started ${join(root, 'releases', name)}`);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  });

  describe('package.json, RELEASE.json and README', () => {
    it('marks the files beside it CommonJS for Passenger, with no dependencies to install', () => {
      const pkg = JSON.parse(
        bundlePackageJson({ name: 'emma-commerce-backend', version: '0.0.1', license: 'UNLICENSED' }, 'release abc'),
      );
      expect(pkg).toEqual({
        name: 'emma-commerce-backend',
        version: '0.0.1',
        description: 'release abc',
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

    it('says how to extract, set up, update and roll back without a shell', () => {
      const readme = bundleReadme('t1', '8');
      for (const text of [
        "Extract the zip with cPanel's File Manager",
        'releases/emma-backend-t1-cpanel/',
        'fill in the empty values of .env',
        'restart the\napplication in Setup Node.js App',
        "Rollback: extract the previous release's zip again",
        'docs/runbooks/deploy-cpanel.md',
      ]) {
        expect(readme).toContain(text);
      }
      expect(readme).not.toMatch(/emma\.sh|Terminal|ssh/i);
    });
  });
});
