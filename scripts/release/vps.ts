import { spawn } from 'node:child_process';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { createGzip } from 'node:zlib';
import { capture, exited, run } from './processes';
import { releaseVersion } from './version';

const REPO = resolve(__dirname, '..', '..');
const RELEASE_DIR = join(REPO, 'release');
const SERVER_FILES_DIR = join(REPO, 'deploy', 'vps');
const SERVER_FILES = ['compose.yaml', 'Caddyfile', 'emma.sh', 'env.template', 'README.txt'];
const PLATFORMS = ['linux/amd64', 'linux/arm64'];
const BUNDLE_FILE = /^emma-backend-([A-Za-z0-9][A-Za-z0-9_.-]*)-vps\.tar$/;
const SAFE_PATH = /^~?[\w./-]*$/;
const SSH_HOST = /^\w[\w.@-]*$/;
const DEPLOY_USAGE =
  'Usage: npm run deploy -- vps <user@host> [--dir ~/emma] [--bundle <path>] [--port <n>] [--ssh-config <file>]';

export async function releaseVps(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      'allow-dirty': { type: 'boolean', default: false },
      platform: { type: 'string', default: 'linux/amd64' },
    },
  });
  const platform = values.platform;
  if (!PLATFORMS.includes(platform)) throw new Error(`--platform must be ${PLATFORMS.join(' or ')}, got "${platform}"`);
  const { tag, commit, dirty, createdAt } = await releaseVersion(REPO, values['allow-dirty']);
  const image = `emma-backend:${tag}`;
  const name = `emma-backend-${tag}-vps`;
  // Read before the build, so the bundle matches the commit above even if the files change while it runs. A CRLF
  // checkout would break emma.sh and the YAML on the server.
  const serverFiles = SERVER_FILES.map((file) => ({
    file,
    text: readFileSync(join(SERVER_FILES_DIR, file), 'utf8').replace(/\r\n/g, '\n'),
  }));

  console.log(`Building ${image} for ${platform}${dirty ? ' from a working tree with uncommitted changes' : ''}`);
  await run(
    'docker',
    [
      'build',
      '--platform',
      platform,
      // A provenance attestation would add a second manifest that docker save and load gain nothing from.
      '--provenance=false',
      '--label',
      `org.opencontainers.image.revision=${commit}`,
      '--label',
      `org.opencontainers.image.version=${tag}`,
      '--tag',
      image,
      '.',
    ],
    REPO,
  );
  const imageId = await capture('docker', ['image', 'inspect', '--format', '{{.Id}}', image]);

  const staging = join(RELEASE_DIR, name);
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  try {
    console.log(`Saving ${image} (docker save | gzip)`);
    await saveImage(image, join(staging, 'image.tar.gz'));
    for (const { file, text } of serverFiles) writeFileSync(join(staging, file), text);
    const release = { tag, commit, dirty, createdAt, image, imageId, platform };
    writeFileSync(join(staging, 'RELEASE.json'), `${JSON.stringify(release, null, 2)}\n`);
    // Relative paths only: Git for Windows' GNU tar reads "C:\..." as a remote host.
    await run('tar', ['-cf', `${name}.tar`, name], RELEASE_DIR);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  const bundle = join(RELEASE_DIR, `${name}.tar`);
  console.log(`Bundle: ${bundle} (${megabytes(statSync(bundle).size)})`);
}

async function saveImage(image: string, file: string): Promise<void> {
  const save = spawn('docker', ['save', image], { stdio: ['ignore', 'pipe', 'inherit'] });
  await Promise.all([exited(save, 'docker save'), pipeline(save.stdout, createGzip(), createWriteStream(file))]);
}

export async function deployVps(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      dir: { type: 'string', default: '~/emma' },
      bundle: { type: 'string' },
      port: { type: 'string' },
      'ssh-config': { type: 'string' },
    },
  });
  const [host, ...extra] = positionals;
  if (!host || extra.length > 0) throw new Error(DEPLOY_USAGE);
  if (!SSH_HOST.test(host)) throw new Error(`"${host}" is not user@host or an ssh config host name`);
  if (values.port !== undefined && !/^\d{1,5}$/.test(values.port)) throw new Error(`--port must be a number`);
  if (!SAFE_PATH.test(values.dir) || values.dir === '') {
    throw new Error(`--dir may use letters, digits, . _ - and /, after an optional leading ~; got "${values.dir}"`);
  }
  const bundle = values.bundle ? resolve(values.bundle) : newestBundle();
  const file = basename(bundle);
  if (!BUNDLE_FILE.test(file)) throw new Error(`${file} is not a VPS bundle (emma-backend-<tag>-vps.tar)`);
  if (!existsSync(bundle)) throw new Error(`${bundle} does not exist`);
  const name = file.slice(0, -'.tar'.length);
  const config = values['ssh-config'] ? ['-F', resolve(values['ssh-config'])] : [];
  const ssh = [...config, ...(values.port ? ['-p', values.port] : [])];
  const scp = [...config, ...(values.port ? ['-P', values.port] : [])];
  const started = Date.now();

  console.log(`Preparing ${values.dir}/releases on ${host}`);
  const pwd = await capture('ssh', [...ssh, host, `mkdir -p ${values.dir}/releases && cd ${values.dir} && pwd`]);
  const store = pwd.split('\n').pop() ?? '';
  if (!/^\/[\w./-]*$/.test(store)) throw new Error(`The store directory on ${host} is "${store}": use a plain path`);

  console.log(`Uploading ${file} (${megabytes(statSync(bundle).size)}) to ${host}:${store}/releases/`);
  await run('scp', [...scp, file, `${host}:${store}/releases/`], dirname(bundle));

  console.log(`Deploying ${name} on ${host}`);
  const remote = `cd ${store}/releases && tar -xf ${file} && rm ${file} && cd ${store} && bash releases/${name}/emma.sh deploy releases/${name}`;
  try {
    await run('ssh', [...ssh, '-t', host, remote]);
  } catch (error) {
    throw new Error(`The deploy on ${host} did not finish (${(error as Error).message}): see the output above`);
  }
  console.log(`Deployed ${name} to ${host} in ${Math.round((Date.now() - started) / 1000)} s`);
}

function newestBundle(): string {
  const bundles = existsSync(RELEASE_DIR) ? readdirSync(RELEASE_DIR).filter((file) => BUNDLE_FILE.test(file)) : [];
  if (bundles.length === 0) throw new Error('No VPS bundle in release/: build one with npm run release -- vps');
  return bundles.map((file) => join(RELEASE_DIR, file)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}

function megabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
