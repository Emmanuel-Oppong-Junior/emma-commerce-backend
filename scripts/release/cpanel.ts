import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  bundleName,
  bundlePackageJson,
  bundleReadme,
  cpanelBuildArgs,
  HOST_FILES,
  parseCpanelReleaseArgs,
  releaseJson,
  rootAppJs,
} from './cpanel-bundle';
import { run } from './processes';
import { releaseVersion } from './version';

const REPO = resolve(__dirname, '..', '..');
const RELEASE_DIR = join(REPO, 'release');
const HOST_FILES_DIR = join(REPO, 'deploy', 'cpanel');
const DOCKERFILE = 'scripts/release/cpanel.Dockerfile';

/**
 * npm run release -- cpanel [--alma 8|9] [--allow-dirty]: one zip to extract into a cPanel Node.js application's root
 * (docs/runbooks/deploy-cpanel.md).
 */
export async function releaseCpanel(args: string[]): Promise<void> {
  const options = parseCpanelReleaseArgs(args);
  const { tag, commit, dirty, createdAt } = await releaseVersion(REPO, options.allowDirty);
  const name = bundleName(tag);
  const filesDir = join(RELEASE_DIR, `${name}.files`);
  const outputDir = join(RELEASE_DIR, `${name}.out`);
  const bundle = join(RELEASE_DIR, `${name}.zip`);
  const source = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
    license?: string;
  };

  for (const dir of [filesDir, outputDir]) rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(filesDir, 'root'), { recursive: true });
  mkdirSync(join(filesDir, 'release'), { recursive: true });
  const started = Date.now();
  try {
    // Read now, so the bundle matches the commit above; a CRLF checkout would break the shell script on a host.
    for (const file of HOST_FILES) {
      const text = readFileSync(join(HOST_FILES_DIR, file), 'utf8').replace(/\r\n/g, '\n');
      writeFileSync(join(filesDir, 'release', file), text);
    }
    writeFileSync(join(filesDir, 'release', 'README.txt'), bundleReadme(tag, options.alma));
    writeFileSync(
      join(filesDir, 'release', 'package.json'),
      bundlePackageJson(source, `Emma Commerce backend, cPanel release ${tag}`),
    );
    writeFileSync(
      join(filesDir, 'release', 'RELEASE.json'),
      releaseJson({ tag, commit, dirty, createdAt, alma: options.alma }),
    );
    writeFileSync(join(filesDir, 'root', 'app.js'), rootAppJs(name));
    writeFileSync(
      join(filesDir, 'root', 'package.json'),
      bundlePackageJson(source, `Emma Commerce backend on cPanel: starts releases/${name}`),
    );

    console.log(
      `Building ${name} on AlmaLinux ${options.alma}${dirty ? ' from a working tree with uncommitted changes' : ''}`,
    );
    await run(
      'docker',
      cpanelBuildArgs({ name, alma: options.alma, dockerfile: DOCKERFILE, filesDir, outputDir }),
      REPO,
    );
    const built = join(outputDir, `${name}.zip`);
    if (!existsSync(built)) throw new Error(`The build wrote no ${relative(REPO, built)}`);
    renameSync(built, bundle);
  } finally {
    for (const dir of [filesDir, outputDir]) rmSync(dir, { recursive: true, force: true });
  }
  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(`Bundle: ${bundle} (${(statSync(bundle).size / 1024 / 1024).toFixed(1)} MB, built in ${seconds} s)`);
}

export function deployCpanel(): Promise<void> {
  return Promise.reject(
    new Error(
      'A cPanel deploy is an upload: extract the zip from npm run release -- cpanel into the Node.js application root ' +
        "with cPanel's File Manager (docs/runbooks/deploy-cpanel.md)",
    ),
  );
}
