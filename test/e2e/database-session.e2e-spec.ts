import { INestApplication } from '@nestjs/common';
import { Prisma } from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { BUILD_DIALECT } from '../../src/prisma/dialects/build-dialect';
import { createTestApp } from '../helpers/app.helper';

const onPostgres = BUILD_DIALECT === 'postgresql';

describe('Database sessions (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  // P9-L: JIT compilation made each facet/search statement take 1-2 s; the app's sessions run without it. MySQL has no JIT.
  (onPostgres ? it : it.skip)('runs every pooled connection with JIT off', async () => {
    const sessions = await Promise.all(
      Array.from({ length: 5 }, () => prisma.$queryRaw<{ jit: string }[]>`SELECT current_setting('jit') AS jit`),
    );

    expect(sessions.map(([row]) => row.jit)).toEqual(['off', 'off', 'off', 'off', 'off']);
  });

  // ADR-0018 §4: raw SQL means on MySQL what it means on PostgreSQL only in sessions set up as MYSQL_SESSION_SQL says.
  (onPostgres ? it.skip : it)(
    'runs every pooled MySQL connection in READ COMMITTED, with ANSI quotes, || as concatenation and UTC',
    async () => {
      // MariaDB 10.11 calls the isolation variable tx_isolation; MySQL 8 dropped that name for transaction_isolation.
      const [{ version }] = await prisma.$queryRaw<{ version: string }[]>`SELECT VERSION() AS "version"`;
      const isolation = Prisma.raw(
        version.includes('MariaDB') ? '@@SESSION.tx_isolation' : '@@SESSION.transaction_isolation',
      );
      const sessions = await Promise.all(
        Array.from(
          { length: 5 },
          () => prisma.$queryRaw<{ isolation: string; sqlMode: string; timeZone: string }[]>`
            SELECT ${isolation} AS "isolation", @@SESSION.sql_mode AS "sqlMode", @@SESSION.time_zone AS "timeZone"`,
        ),
      );

      for (const [session] of sessions) {
        expect(session).toMatchObject({ isolation: 'READ-COMMITTED', timeZone: '+00:00' });
        expect(session.sqlMode.split(',')).toEqual(expect.arrayContaining(['ANSI_QUOTES', 'PIPES_AS_CONCAT']));
      }
    },
  );
});
