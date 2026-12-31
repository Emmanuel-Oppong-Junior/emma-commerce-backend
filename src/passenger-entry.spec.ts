import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ENTRY = resolve(__dirname, '..', 'deploy', 'cpanel', 'app.js');
const REPORT_SETTINGS =
  'process.stdout.write(JSON.stringify({ role: process.env.ROLE, metrics: process.env.METRICS_ENABLED, ' +
  'sentry: process.env.SENTRY_DSN, threads: process.env.UV_THREADPOOL_SIZE }));';

// The entry where the cPanel bundle has it (P12-C.2): at the root, next to dist/, whose main.js here only reports the
// settings it was started with.
describe('Passenger entry (deploy/cpanel/app.js)', () => {
  let bundle: string;
  let appRoot: string;

  // As Passenger's loader does: require() the startup file, from the application root as working directory.
  const startFrom = (cwd: string, env: NodeJS.ProcessEnv) =>
    JSON.parse(
      execFileSync(process.execPath, ['-e', 'require(process.argv[1])', join(bundle, 'app.js')], {
        cwd,
        env: { ...process.env, SENTRY_DSN: undefined, UV_THREADPOOL_SIZE: undefined, ...env },
        encoding: 'utf8',
      }),
    ) as Record<string, string | undefined>;

  beforeAll(() => {
    bundle = mkdtempSync(join(tmpdir(), 'emma-cpanel-entry-'));
    copyFileSync(ENTRY, join(bundle, 'app.js'));
    mkdirSync(join(bundle, 'dist'));
    writeFileSync(join(bundle, 'dist', 'main.js'), REPORT_SETTINGS);
    appRoot = mkdtempSync(join(tmpdir(), 'emma-cpanel-root-'));
    writeFileSync(
      join(appRoot, '.env'),
      'ROLE=worker\nMETRICS_ENABLED=true\nSENTRY_DSN=https://key@sentry.example.com/1\nUV_THREADPOOL_SIZE=4\n',
    );
  });

  afterAll(() => {
    rmSync(bundle, { recursive: true, force: true });
    rmSync(appRoot, { recursive: true, force: true });
  });

  it('starts dist/main.js beside it as one process without metrics, whatever the environment says', () => {
    expect(startFrom(tmpdir(), { ROLE: 'api', METRICS_ENABLED: 'true' })).toEqual({ role: 'all', metrics: 'false' });
  });

  it('loads .env from the application root before the app starts, the environment winning over it', () => {
    expect(startFrom(appRoot, { UV_THREADPOOL_SIZE: '2' })).toEqual({
      role: 'all',
      metrics: 'false',
      sentry: 'https://key@sentry.example.com/1',
      threads: '2',
    });
  });
});
