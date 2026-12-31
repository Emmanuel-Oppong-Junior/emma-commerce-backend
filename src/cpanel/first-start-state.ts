/**
 * Where a cPanel process stands while it sets itself up (P12-C.4), and what its early server answers meanwhile. Pure:
 * src/cpanel/first-start.ts moves the state and serves the answers.
 */

export type SetupStep =
  'runtime' | 'settings' | 'database' | 'lock' | 'backup' | 'migrate' | 'guards' | 'owner' | 'start';

export const SETUP_IN_PROGRESS = 'SETUP_IN_PROGRESS';
export const SETUP_FAILED = 'SETUP_FAILED';

export type SetupState =
  | { kind: 'in-progress'; step: SetupStep; detail: string; migration?: string }
  | {
      kind: 'failed';
      step: SetupStep;
      error: string;
      /** What to do about it, in plain words. */
      action: string;
      migration?: string;
      /** Settings to fill in, by name only. */
      missing?: string[];
      /** A failure that clears by itself (the database unreachable): setup runs again then. */
      retryAt?: Date;
    }
  | { kind: 'ready' };

export interface SetupAnswer {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

const RETRY_IN_PROGRESS_SECONDS = 10;

/** The answer to a request while the process is not ready: 200 on /health/live, 503 with the reason elsewhere. */
export function setupAnswer(state: Exclude<SetupState, { kind: 'ready' }>, url: string, now: Date): SetupAnswer {
  const path = url.split('?')[0].replace(/\/+$/, '') || '/';
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  if (path === '/health/live') {
    return { status: 200, headers, body: { status: 'ok', timestamp: now.toISOString(), setup: state.kind } };
  }
  const retryAfter = retryAfterSeconds(state, now);
  if (retryAfter !== undefined) headers['Retry-After'] = String(retryAfter);
  const reason = state.kind === 'failed' ? SETUP_FAILED : SETUP_IN_PROGRESS;
  const details = {
    reason,
    step: state.step,
    ...(state.migration && { migration: state.migration }),
    ...(state.kind === 'failed' && state.missing?.length && { missing: state.missing }),
    ...(retryAfter !== undefined && { retryAfterSeconds: retryAfter }),
  };
  const message = setupMessage(state);
  if (path === '/graphql') {
    return {
      status: 503,
      headers,
      body: { errors: [{ message, extensions: { code: 'SERVICE_UNAVAILABLE', ...details } }] },
    };
  }
  return {
    status: 503,
    headers,
    body: { statusCode: 503, timestamp: now.toISOString(), path: url, message, ...details },
  };
}

export function setupMessage(state: Exclude<SetupState, { kind: 'ready' }>): string {
  if (state.kind === 'in-progress') return `The store is being set up (${state.detail}); try again in a moment`;
  return `Setup failed at ${state.step}: ${state.error}. ${state.action}`;
}

function retryAfterSeconds(state: Exclude<SetupState, { kind: 'ready' }>, now: Date): number | undefined {
  if (state.kind === 'in-progress') return RETRY_IN_PROGRESS_SECONDS;
  if (!state.retryAt) return undefined;
  return Math.max(1, Math.ceil((state.retryAt.getTime() - now.getTime()) / 1000));
}
