import { spawn } from 'node:child_process';
import {
  accessSync,
  chmodSync,
  constants,
  createWriteStream,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

// The dump a cPanel process takes before an update's migrations (P12-C.4): mysqldump (or mariadb-dump) with the
// credentials of DATABASE_URL in an option file, never on the command line, gzipped into backups/ (mode 700), the
// newest few kept.

export const KEPT_DUMPS = 5;
const DUMP_TOOLS = ['mysqldump', 'mariadb-dump'];
const COMPLETED = '-- Dump completed';

/** A mysql client option file for DATABASE_URL. */
export function clientOptionFile(url: string): string {
  const parsed = new URL(url);
  const quoted = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const lines = ['[client]', `user=${quoted(decodeURIComponent(parsed.username))}`];
  if (parsed.password !== '') lines.push(`password=${quoted(decodeURIComponent(parsed.password))}`);
  lines.push(`host=${quoted(parsed.hostname.replace(/^\[(.*)\]$/, '$1'))}`);
  if (parsed.port !== '') lines.push(`port=${parsed.port}`);
  const socket = parsed.searchParams.get('socketPath');
  if (socket) lines.push(`socket=${quoted(socket)}`);
  return `${lines.join('\n')}\n`;
}

/** The dump files of backups/ to delete so that the newest `keep` stay (their names start with the UTC time). */
export function dumpsToDelete(names: readonly string[], keep: number): string[] {
  const dumps = names.filter((name) => /^emma-\d{8}T\d{6}Z-.+\.sql\.gz$/.test(name)).sort();
  return dumps.slice(0, Math.max(0, dumps.length - keep));
}

export function findDumpTool(path = process.env.PATH ?? ''): string | undefined {
  const dirs = [...path.split(delimiter).filter(Boolean), '/usr/bin', '/usr/local/bin'];
  for (const tool of DUMP_TOOLS) {
    const found = dirs.map((dir) => join(dir, tool)).find(isExecutable);
    if (found) return found;
  }
  return undefined;
}

function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Dumps the database of `url` into `<backupsDir>/emma-<UTC time>-<label>.sql.gz` and returns its name. Refuses a dump
 * that did not end with mysqldump's completion line.
 */
export async function dumpDatabase(tool: string, url: string, backupsDir: string, label: string): Promise<string> {
  mkdirSync(backupsDir, { recursive: true, mode: 0o700 });
  chmodSync(backupsDir, 0o700);
  const database = decodeURIComponent(new URL(url).pathname.slice(1));
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');
  const name = `emma-${stamp}-${label.replace(/[^A-Za-z0-9_.-]/g, '-')}.sql.gz`;
  const options = join(backupsDir, `.client-${process.pid}.cnf`);
  const partial = join(backupsDir, `${name}.partial`);
  writeFileSync(options, clientOptionFile(url), { mode: 0o600 });
  try {
    const help = await output(tool, ['--help']);
    // A MySQL 8 client asks for histograms MariaDB lacks and writes GTID settings an import without SUPER refuses.
    const extra = [
      ...(help.includes('--column-statistics') ? ['--column-statistics=0'] : []),
      ...(help.includes('--set-gtid-purged') ? ['--set-gtid-purged=OFF'] : []),
    ];
    const args = [
      `--defaults-extra-file=${options}`,
      '--single-transaction',
      '--no-tablespaces',
      '--triggers',
      '--hex-blob',
      ...extra,
      database,
    ];
    const child = spawn(tool, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    let errors = '';
    child.stderr.on('data', (chunk: Buffer) => (errors = (errors + chunk.toString('utf8')).slice(-2000)));
    const keepTail = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        tail = (tail + chunk.toString('utf8')).slice(-200);
        done(null, chunk);
      },
    });
    const exited = new Promise<number>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code) => resolve(code ?? 1));
    });
    await pipeline(child.stdout, keepTail, createGzip(), createWriteStream(partial, { mode: 0o600 }));
    const code = await exited;
    if (code !== 0 || !tail.trimEnd().split('\n').pop()?.startsWith(COMPLETED)) {
      throw new Error(firstLine(errors) || `${tool} ended with code ${code} before the dump was complete`);
    }
    renameSync(partial, join(backupsDir, name));
  } finally {
    rmSync(options, { force: true });
    rmSync(partial, { force: true });
  }
  for (const old of dumpsToDelete(readdirSync(backupsDir), KEPT_DUMPS)) rmSync(join(backupsDir, old), { force: true });
  return name;
}

function output(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let text = '';
    child.stdout.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
    child.once('error', reject);
    child.once('close', () => resolve(text));
  });
}

function firstLine(text: string): string {
  return (
    text
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line !== '' && !/Using a password|deprecated/i.test(line)) ?? ''
  );
}
