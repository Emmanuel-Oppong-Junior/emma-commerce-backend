export const STATE_BACKENDS = ['redis', 'database'] as const;

export type StateBackend = (typeof STATE_BACKENDS)[number];

/**
 * Where background jobs (and, from P12-R.2, the other shared state) live: Redis, or the database on hosts without it
 * (ADR-0019 rule 4). Explicit, never a fallback: unset is `redis`, anything else unknown stops startup.
 */
export function selectStateBackend(value: string | undefined): StateBackend {
  const backend = value ?? 'redis';
  if (!(STATE_BACKENDS as readonly string[]).includes(backend)) {
    throw new Error(`Unknown STATE_BACKEND "${backend}": set it to one of ${STATE_BACKENDS.join(', ')}`);
  }
  return backend as StateBackend;
}
