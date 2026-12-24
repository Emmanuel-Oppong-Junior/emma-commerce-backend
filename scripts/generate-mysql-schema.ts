import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { toMysqlSchema } from '../src/prisma/dialects/mysql-schema';

// Writes prisma/mysql/schema.prisma from prisma/schema.prisma (ADR-0018 §3), formatted by `prisma format`.
function main(): void {
  const source = resolve('prisma/schema.prisma');
  const target = resolve('prisma/mysql/schema.prisma');
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, toMysqlSchema(readFileSync(source, 'utf8')));
  execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'format', '--schema', target], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  console.log(`Wrote ${target}`);
}

main();
