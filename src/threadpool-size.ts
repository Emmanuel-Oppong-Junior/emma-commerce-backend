const MIN_THREADPOOL_SIZE = 4;

/** An explicit UV_THREADPOOL_SIZE wins; otherwise one thread per CPU, never below libuv's default of 4. */
export function threadpoolSize(configured: string | undefined, cpus: number): string {
  return configured?.trim() || String(Math.max(MIN_THREADPOOL_SIZE, cpus));
}
