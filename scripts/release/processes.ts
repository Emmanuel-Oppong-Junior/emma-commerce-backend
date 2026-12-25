import { ChildProcess, spawn } from 'node:child_process';

// No shell anywhere: arguments reach the program exactly as given. git, docker, tar, ssh and scp are .exe files on
// Windows, which spawn finds on PATH without one.

export function run(command: string, args: string[], cwd?: string): Promise<void> {
  return exited(spawn(command, args, { cwd, stdio: 'inherit' }), command);
}

/** stdout, trimmed; stdin and stderr stay on the terminal, so ssh can still ask to trust a new host. */
export async function capture(command: string, args: string[], cwd?: string): Promise<string> {
  const child = spawn(command, args, { cwd, stdio: ['inherit', 'pipe', 'inherit'] });
  const chunks: Buffer[] = [];
  child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
  await exited(child, command);
  return Buffer.concat(chunks).toString('utf8').trim();
}

export function exited(child: ChildProcess, command: string): Promise<void> {
  return new Promise((resolve, reject) => {
    child.once('error', (error) => reject(new Error(`Could not run ${command}: ${error.message}`)));
    child.once('close', (code, signal) =>
      code === 0 ? resolve() : reject(new Error(`${command} failed (${signal ?? `exit code ${code}`})`)),
    );
  });
}
