import { Prisma } from '../../generated/prisma/client';
import { rowLockClausesFor } from './row-locks';

const select = (clause: Prisma.Sql) => Prisma.sql`SELECT v.id FROM "Variant" v WHERE v.id = ${'v1'} ${clause}`;

describe('RowLocks on PostgreSQL', () => {
  const locks = rowLockClausesFor('postgresql');

  it('keeps the strengths and OF lists PostgreSQL always used', () => {
    expect(locks.noKeyUpdate().sql).toBe('FOR NO KEY UPDATE');
    expect(locks.share().sql).toBe('FOR SHARE');
    expect(locks.share('v', 'p').sql).toBe('FOR SHARE OF v, p');
    expect(locks.noKeyUpdate('c').sql).toBe('FOR NO KEY UPDATE OF c');
  });

  it('ends a statement without taking a parameter', () => {
    const statement = select(locks.share('v'));

    expect(statement.text).toBe('SELECT v.id FROM "Variant" v WHERE v.id = $1 FOR SHARE OF v');
    expect(statement.values).toEqual(['v1']);
  });
});

describe('RowLocks on MySQL', () => {
  const locks = rowLockClausesFor('mysql');

  it('locks exclusively for NO KEY UPDATE and in share mode for FOR SHARE, without OF (MariaDB has none)', () => {
    expect(locks.noKeyUpdate().sql).toBe('FOR UPDATE');
    expect(locks.noKeyUpdate('c').sql).toBe('FOR UPDATE');
    expect(locks.share().sql).toBe('LOCK IN SHARE MODE');
    expect(locks.share('v', 'p').sql).toBe('LOCK IN SHARE MODE');
  });

  it('ends a statement without taking a parameter', () => {
    const statement = select(locks.share('v', 'p'));

    expect(statement.sql).toBe('SELECT v.id FROM "Variant" v WHERE v.id = ? LOCK IN SHARE MODE');
    expect(statement.values).toEqual(['v1']);
  });
});

describe.each(['postgresql', 'mysql'] as const)('RowLocks aliases on %s', (dialect) => {
  it.each(['v; DROP TABLE x', '"Variant"', 'v.id', ''])('refuses %j as a table alias', (alias) => {
    expect(() => rowLockClausesFor(dialect).share(alias)).toThrow(/Not a table alias/);
  });
});
