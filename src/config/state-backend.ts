import { ConfigModule } from '@nestjs/config';

export const STATE_BACKENDS = ['redis', 'database'] as const;

export type StateBackend = (typeof STATE_BACKENDS)[number];

// Explicit, never a fallback (ADR-0019 rule 4): an unknown value stops startup instead of picking a backend.
export function selectStateBackend(value: string | undefined): StateBackend {
  const backend = value ?? 'redis';
  if (!(STATE_BACKENDS as readonly string[]).includes(backend)) {
    throw new Error(`Unknown STATE_BACKEND "${backend}": set it to one of ${STATE_BACKENDS.join(', ')}`);
  }
  return backend as StateBackend;
}

/** For a module's forRoot: waits for the env, so STATE_BACKEND from a .env file counts. */
export async function loadedStateBackend(): Promise<StateBackend> {
  await ConfigModule.envVariablesLoaded;
  return selectStateBackend(process.env.STATE_BACKEND);
}
