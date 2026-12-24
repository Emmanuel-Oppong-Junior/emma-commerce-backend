import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaPg } from '@prisma/adapter-pg';
import { driverAdapterFor, mariaDbPoolConfig, MYSQL_SESSION_SQL } from './driver-adapter';

describe('driverAdapterFor', () => {
  it('picks the pg adapter for a PostgreSQL URL and the MariaDB adapter for a MySQL one', () => {
    expect(driverAdapterFor('postgresql://shop:secret@db:5432/shop', 'postgresql')).toBeInstanceOf(PrismaPg);
    expect(driverAdapterFor('mysql://shop:secret@localhost:3306/shop', 'mysql')).toBeInstanceOf(PrismaMariaDb);
    expect(driverAdapterFor('mariadb://shop:secret@localhost/shop', 'mysql')).toBeInstanceOf(PrismaMariaDb);
  });

  it('refuses a URL for the other database than the generated client, saying how to fix it', () => {
    expect(() => driverAdapterFor('mysql://shop:hunter2@localhost/shop', 'postgresql')).toThrow(
      'DATABASE_URL names a mysql database but the Prisma client was generated for postgresql: generate the mysql ' +
        'client with `npm run generate:mysql` or point DATABASE_URL at postgresql',
    );
    expect(() => driverAdapterFor('postgres://shop:hunter2@db/shop', 'mysql')).toThrow(
      /generate the postgresql client with `npx prisma generate`/,
    );
    expect(() => driverAdapterFor('postgres://shop:hunter2@db/shop', 'mysql')).not.toThrow(/hunter2/);
  });
});

describe('mariaDbPoolConfig', () => {
  it('reads the connection from the URL and sets up every session the PostgreSQL way', () => {
    expect(mariaDbPoolConfig('mysql://shop%40main:p%40ss%3Aword@db.example.com:3307/shop_live')).toEqual({
      host: 'db.example.com',
      port: 3307,
      user: 'shop@main',
      password: 'p@ss:word',
      database: 'shop_live',
      initSql: MYSQL_SESSION_SQL,
    });
    expect(MYSQL_SESSION_SQL).toEqual([
      'SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED',
      "SET SESSION sql_mode = CONCAT_WS(',', NULLIF(@@SESSION.sql_mode, ''), 'ANSI_QUOTES', 'PIPES_AS_CONCAT'), " +
        "time_zone = '+00:00'",
    ]);
  });

  it('passes query parameters on as driver options, numbers and booleans typed', () => {
    expect(mariaDbPoolConfig('mariadb://shop@[::1]/shop?connectionLimit=5&ssl=true&timezone=Z')).toEqual({
      connectionLimit: 5,
      ssl: true,
      timezone: 'Z',
      host: '::1',
      user: 'shop',
      password: undefined,
      database: 'shop',
      initSql: MYSQL_SESSION_SQL,
    });
  });

  it('keeps its session settings over a query parameter of the same name', () => {
    expect(mariaDbPoolConfig('mysql://shop@db/shop?initSql=SET%20x%3D1').initSql).toBe(MYSQL_SESSION_SQL);
  });

  it('refuses a URL without a database', () => {
    expect(() => mariaDbPoolConfig('mysql://shop:secret@db:3306/')).toThrow('DATABASE_URL names no database');
  });
});
