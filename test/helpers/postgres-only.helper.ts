import { BUILD_DIALECT } from '../../src/prisma/dialects/build-dialect';

const onPostgres = BUILD_DIALECT === 'postgresql';

/**
 * `describe` for tests that only mean something on PostgreSQL, such as replays of its migration history (MySQL's
 * history starts at its own baseline, ADR-0018 §5): skipped on a MySQL build, never on PostgreSQL. Say why in one line
 * where it is used.
 */
export const describeOnPostgres: jest.Describe = onPostgres ? describe : describe.skip;

/** `it` for one such test, as `describeOnPostgres`. */
export const itOnPostgres: jest.It = onPostgres ? it : it.skip;
