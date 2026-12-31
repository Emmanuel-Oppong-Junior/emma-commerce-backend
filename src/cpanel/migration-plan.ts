/**
 * What a cPanel process has to do about migrations at its start (P12-C.4): compare the release's migrations with the
 * rows of _prisma_migrations, and read Prisma's report of a failed one. Pure.
 */

/** A row of _prisma_migrations. */
export interface MigrationRow {
  name: string;
  finished: boolean;
  rolledBack: boolean;
  /** Prisma's log of a failed attempt. */
  logs: string | null;
}

export interface MigrationPlan {
  /** No migration applied yet: a first install. */
  fresh: boolean;
  /** The release's migrations not applied yet, in order. */
  pending: string[];
  /** Applied migrations the release does not have (a rollback to an older release). */
  unknown: string[];
  /** A migration started and never finished: it failed, or another process is applying it. */
  unfinished?: { name: string; error: string };
}

/** `rows` is null when the database has no _prisma_migrations table yet. */
export function migrationPlan(release: readonly string[], rows: readonly MigrationRow[] | null): MigrationPlan {
  const applied = new Set((rows ?? []).filter((row) => row.finished && !row.rolledBack).map((row) => row.name));
  const unfinished = (rows ?? []).find((row) => !row.finished && !row.rolledBack);
  return {
    fresh: applied.size === 0,
    pending: [...release].sort().filter((name) => !applied.has(name)),
    unknown: [...applied].filter((name) => !release.includes(name)).sort(),
    ...(unfinished && { unfinished: { name: unfinished.name, error: firstErrorLine(unfinished.logs ?? '') } }),
  };
}

/** The migration and database error of a failed `prisma migrate deploy`, from its output. */
export function prismaMigrationFailure(output: string): { migration?: string; error: string } {
  const migration =
    /Migration name: (\S+)/.exec(output)?.[1] ?? [...output.matchAll(/Applying migration `([^`]+)`/g)].pop()?.[1];
  const databaseError = /Database error:\s*\n(.+)/.exec(output)?.[1];
  const prismaError = /Error: (P\d{4})/.exec(output)?.[1];
  const error =
    databaseError?.trim() ||
    firstErrorLine(output) ||
    (prismaError ? `Prisma error ${prismaError}` : 'the migration failed (see the log)');
  return { ...(migration && { migration }), error: clip(error) };
}

function firstErrorLine(text: string): string {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const databaseError = lines.findIndex((line) => /^Database error:?$/.test(line));
  const line =
    (databaseError >= 0 ? lines[databaseError + 1] : undefined) ??
    lines.find((candidate) => /error/i.test(candidate)) ??
    lines[0] ??
    '';
  return clip(line);
}

function clip(text: string): string {
  return text.length > 300 ? `${text.slice(0, 297)}...` : text;
}
