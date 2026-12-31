import { clientOptionFile, dumpsToDelete } from './database-dump';
import { migrationPlan, prismaMigrationFailure } from './migration-plan';

const RELEASE = ['20261231100000_baseline', '20261231200000_security_state', '20270101200000_mysql_search'];
const done = (name: string) => ({ name, finished: true, rolledBack: false, logs: null });

// What `prisma migrate deploy` 7.10 prints when a MySQL migration fails.
const PRISMA_FAILURE = `Prisma schema loaded from prisma/mysql/schema.prisma.
Datasource "db": MySQL database "shop_store" at "localhost:3306"

4 migrations found in prisma/migrations

Applying migration \`20270115100000_drill_broken\`
Error: P3018

A migration failed to apply. New migrations cannot be applied before the error is recovered from. Read more about how to resolve migration issues in a production database: https://pris.ly/d/migrate-resolve

Migration name: 20270115100000_drill_broken

Database error code: 1146

Database error:
Table 'shop_store.NoSuchTable' doesn't exist

Please check the query number 1 from the migration file.
`;

describe('cPanel first start: migrations', () => {
  it('sees a first install when no migration was applied', () => {
    expect(migrationPlan(RELEASE, null)).toEqual({ fresh: true, pending: RELEASE, unknown: [] });
    expect(migrationPlan(RELEASE, [])).toMatchObject({ fresh: true, pending: RELEASE });
  });

  it('lists the release migrations not applied yet, in order, on an update', () => {
    const plan = migrationPlan([...RELEASE].reverse(), [done(RELEASE[0])]);
    expect(plan).toEqual({ fresh: false, pending: RELEASE.slice(1), unknown: [] });
  });

  it('names migrations the database has and the release lacks (a rollback)', () => {
    const plan = migrationPlan(RELEASE.slice(0, 2), RELEASE.map(done));
    expect(plan).toEqual({ fresh: false, pending: [], unknown: [RELEASE[2]] });
  });

  it('reports a migration started and never finished with the database error of its log', () => {
    const plan = migrationPlan(RELEASE, [
      done(RELEASE[0]),
      {
        name: RELEASE[1],
        finished: false,
        rolledBack: false,
        logs: "Database error code: 1050\n\nDatabase error:\nTable 'StateEntry' already exists\n\nPlease check the query",
      },
    ]);
    expect(plan.unfinished).toEqual({ name: RELEASE[1], error: "Table 'StateEntry' already exists" });
    expect(plan.pending).toEqual(RELEASE.slice(1));
  });

  it('ignores a migration rolled back with prisma migrate resolve', () => {
    const plan = migrationPlan(RELEASE, [
      done(RELEASE[0]),
      { name: RELEASE[1], finished: false, rolledBack: true, logs: 'x' },
    ]);
    expect(plan.unfinished).toBeUndefined();
  });

  it("reads Prisma's report of a failed migration", () => {
    expect(prismaMigrationFailure(PRISMA_FAILURE)).toEqual({
      migration: '20270115100000_drill_broken',
      error: "Table 'shop_store.NoSuchTable' doesn't exist",
    });
    expect(prismaMigrationFailure("Error: P1001: Can't reach database server at `db`:`3306`")).toEqual({
      error: "Error: P1001: Can't reach database server at `db`:`3306`",
    });
  });
});

describe('cPanel first start: dumps before an update', () => {
  it('writes the database credentials into a client option file, quoted', () => {
    expect(clientOptionFile('mysql://shop%5Fapi:p%40ss%22w%5Cd@localhost:3306/shop_store?connectionLimit=5')).toBe(
      '[client]\nuser="shop_api"\npassword="p@ss\\"w\\\\d"\nhost="localhost"\nport=3306\n',
    );
    expect(clientOptionFile('mysql://u@localhost/db?socketPath=/var/lib/mysql/mysql.sock')).toBe(
      '[client]\nuser="u"\nhost="localhost"\nsocket="/var/lib/mysql/mysql.sock"\n',
    );
  });

  it('keeps the newest dumps and nothing else of backups/ is deleted', () => {
    const names = [
      'emma-20270101T000000Z-before-a.sql.gz',
      'emma-20270103T000000Z-before-c.sql.gz',
      'emma-20270102T000000Z-before-b.sql.gz',
      'keep-me.txt',
      '.client-123.cnf',
    ];
    expect(dumpsToDelete(names, 2)).toEqual(['emma-20270101T000000Z-before-a.sql.gz']);
    expect(dumpsToDelete(names, 5)).toEqual([]);
  });
});
