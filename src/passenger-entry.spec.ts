import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ENTRY = resolve(__dirname, '..', 'deploy', 'cpanel', 'app.js');
const REPORT_SETTINGS =
  'process.stdout.write(JSON.stringify({ role: process.env.ROLE, metrics: process.env.METRICS_ENABLED }));';

// The entry where the cPanel bundle has it (P12-C.2): at the root, next to dist/, whose main.js here only reports the
// settings it was started with.
describe('Passenger entry (deploy/cpanel/app.js)', () => {
  let bundle: string;

  beforeAll(() => {
    bundle = mkdtempSync(join(tmpdir(), 'emma-cpanel-entry-'));
    copyFileSync(ENTRY, join(bundle, 'app.js'));
    mkdirSync(join(bundle, 'dist'));
    writeFileSync(join(bundle, 'dist', 'main.js'), REPORT_SETTINGS);
  });

  afterAll(() => rmSync(bundle, { recursive: true, force: true }));

  it('starts dist/main.js beside it as one process without metrics, whatever the environment says', () => {
    // As Passenger's loader does: require() the startup file, from another directory.
    const output = execFileSync(process.execPath, ['-e', 'require(process.argv[1])', join(bundle, 'app.js')], {
      cwd: tmpdir(),
      env: { ...process.env, ROLE: 'api', METRICS_ENABLED: 'true' },
      encoding: 'utf8',
    });

    expect(JSON.parse(output)).toEqual({ role: 'all', metrics: 'false' });
  });
});
