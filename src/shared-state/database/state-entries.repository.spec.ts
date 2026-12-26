import { Prisma } from '../../generated/prisma/client';
import { STATE_KEY_MAX_LENGTH, StateEntriesRepository } from './state-entries.repository';
import { StoredValue } from './stored-value';

const NOW = new Date('2026-12-26T10:00:00.000Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);

function fakePrisma() {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(),
    stateEntry: {
      findMany: jest.fn().mockResolvedValue([]),
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  // The interactive transaction runs on the same fake client.
  prisma.$transaction.mockImplementation((work: (tx: typeof prisma) => Promise<unknown>) => work(prisma));
  return prisma;
}

function build() {
  const prisma = fakePrisma();
  return { prisma, repository: new StateEntriesRepository(prisma as never) };
}

/** The SQL of the nth raw query with its parameters as ? (lists expanded), and the parameters. */
function rawQuery(prisma: ReturnType<typeof fakePrisma>, call = 0): { sql: string; params: unknown[] } {
  const [strings, ...values] = prisma.$queryRaw.mock.calls[call] as [TemplateStringsArray, ...Prisma.Sql[]];
  const query = Prisma.sql(strings, ...values);
  return { sql: query.sql, params: query.values };
}

const locked = (key: string, stored: StoredValue) => ({ key, ...stored });

describe('StateEntriesRepository', () => {
  it('reads live values with one query on the keys, an expired row counting as absent', async () => {
    const { prisma, repository } = build();
    prisma.stateEntry.findMany.mockResolvedValue([{ key: 'k1', value: '3', expiresAt: later(1_000) }]);

    const live = await repository.live(['k1', 'k2'], NOW);

    expect(live).toEqual(new Map([['k1', { value: '3', expiresAt: later(1_000) }]]));
    expect(prisma.stateEntry.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.stateEntry.findMany).toHaveBeenCalledWith({
      where: { key: { in: ['k1', 'k2'] }, OR: [{ expiresAt: null }, { expiresAt: { gt: NOW } }] },
    });
    await expect(repository.live([], NOW)).resolves.toEqual(new Map());
    expect(prisma.stateEntry.findMany).toHaveBeenCalledTimes(1);
  });

  describe('put (SET)', () => {
    const stored = { value: '1', expiresAt: later(60_000) };

    it('inserts a new key in one statement', async () => {
      const { prisma, repository } = build();

      await repository.put('k1', stored);

      expect(prisma.stateEntry.createMany).toHaveBeenCalledWith({
        data: [{ key: 'k1', ...stored }],
        skipDuplicates: true,
      });
      expect(prisma.stateEntry.updateMany).not.toHaveBeenCalled();
    });

    it('overwrites a key that exists, live or not', async () => {
      const { prisma, repository } = build();
      prisma.stateEntry.createMany.mockResolvedValue({ count: 0 });

      await repository.put('k1', stored);

      expect(prisma.stateEntry.updateMany).toHaveBeenCalledWith({ where: { key: 'k1' }, data: stored });
    });

    it('fails rather than loop when the row keeps vanishing between the two statements', async () => {
      const { prisma, repository } = build();
      prisma.stateEntry.createMany.mockResolvedValue({ count: 0 });
      prisma.stateEntry.updateMany.mockResolvedValue({ count: 0 });

      await expect(repository.put('k1', stored)).rejects.toThrow('kept vanishing');
      expect(prisma.stateEntry.createMany).toHaveBeenCalledTimes(3);
    });
  });

  describe('putIfAbsent (SET NX)', () => {
    const stored = { value: '1', expiresAt: later(60_000) };

    it('takes a new key with the insert', async () => {
      const { prisma, repository } = build();

      await expect(repository.putIfAbsent('k1', stored, NOW)).resolves.toBe(true);
      expect(prisma.stateEntry.updateMany).not.toHaveBeenCalled();
    });

    it('takes over an expired row only, conditionally, so of two takers one wins', async () => {
      const { prisma, repository } = build();
      prisma.stateEntry.createMany.mockResolvedValue({ count: 0 });
      prisma.stateEntry.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });

      await expect(repository.putIfAbsent('k1', stored, NOW)).resolves.toBe(true);
      await expect(repository.putIfAbsent('k1', stored, NOW)).resolves.toBe(false);
      expect(prisma.stateEntry.updateMany).toHaveBeenCalledWith({
        where: { key: 'k1', expiresAt: { lte: NOW } },
        data: stored,
      });
    });
  });

  describe('change (an atomic step)', () => {
    it('locks the keys in key order, outside-inserted as expired placeholders first, and writes what the step says', async () => {
      const { prisma, repository } = build();
      prisma.$queryRaw.mockResolvedValue([
        locked('a', { value: '2', expiresAt: later(5_000) }),
        locked('b', { value: '', expiresAt: new Date(0) }),
        locked('c', { value: '9', expiresAt: null }),
      ]);
      const step = jest.fn().mockReturnValue({
        result: 'done',
        writes: new Map([
          ['b', { value: '1', expiresAt: later(60_000) }],
          ['c', null],
        ]),
      });

      await expect(repository.change(['c', 'a', 'b', 'a'], NOW, step)).resolves.toBe('done');

      expect(prisma.stateEntry.createMany).toHaveBeenCalledWith({
        data: ['a', 'b', 'c'].map((key) => ({ key, value: '', expiresAt: new Date(0) })),
        skipDuplicates: true,
      });
      expect(prisma.stateEntry.createMany.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.$transaction.mock.invocationCallOrder[0],
      );
      const { sql, params } = rawQuery(prisma);
      expect(sql.replace(/\s+/g, ' ').trim()).toBe(
        'SELECT "key", "value", "expiresAt" FROM "StateEntry" WHERE "key" IN (?,?,?) ORDER BY "key" FOR UPDATE',
      );
      expect(params).toEqual(['a', 'b', 'c']);
      expect(step).toHaveBeenCalledWith(
        new Map([
          ['a', { value: '2', expiresAt: later(5_000) }],
          ['c', { value: '9', expiresAt: null }],
        ]),
      );
      expect(prisma.stateEntry.updateMany).toHaveBeenCalledWith({
        where: { key: 'b' },
        data: { value: '1', expiresAt: later(60_000) },
      });
      expect(prisma.stateEntry.deleteMany).toHaveBeenCalledWith({ where: { key: 'c' } });
    });

    it('starts again when the purge deleted a row before it was locked, and gives up after three rounds', async () => {
      const { prisma, repository } = build();
      const step = jest.fn().mockReturnValue({ result: 'done' });
      prisma.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([locked('a', { value: '', expiresAt: null })]);

      await expect(repository.change(['a'], NOW, step)).resolves.toBe('done');
      expect(prisma.stateEntry.createMany).toHaveBeenCalledTimes(2);
      expect(step).toHaveBeenCalledTimes(1);

      prisma.$queryRaw.mockResolvedValue([]);
      await expect(repository.change(['a'], NOW, step)).rejects.toThrow('kept vanishing');
    });

    it('refuses a step that writes a key it did not lock', async () => {
      const { prisma, repository } = build();
      prisma.$queryRaw.mockResolvedValue([locked('a', { value: '1', expiresAt: null })]);
      const step = () => ({ result: null, writes: new Map([['b', null]]) });

      await expect(repository.change(['a'], NOW, step)).rejects.toThrow('had not locked');
      expect(prisma.stateEntry.deleteMany).not.toHaveBeenCalled();
    });

    it('uses only SQL that PostgreSQL, MySQL 8 and MariaDB 10.6 share', async () => {
      const { prisma, repository } = build();
      prisma.$queryRaw.mockResolvedValue([locked('a', { value: '1', expiresAt: null })]);

      await repository.change(['a'], NOW, () => ({ result: null }));

      const { sql } = rawQuery(prisma);
      expect(sql).not.toMatch(/RETURNING|ON CONFLICT|::|ILIKE|NOW\(\)/i);
    });
  });

  it('purges a batch of expired rows it locks, skipping the rows steps hold, in portable SQL', async () => {
    const { prisma, repository } = build();
    prisma.$queryRaw.mockResolvedValue([{ key: 'a' }, { key: 'b' }]);
    prisma.stateEntry.deleteMany.mockResolvedValue({ count: 2 });

    await expect(repository.purgeExpired(prisma as never, NOW, 500)).resolves.toBe(2);

    const { sql, params } = rawQuery(prisma);
    expect(sql.replace(/\s+/g, ' ').trim()).toBe(
      'SELECT "key" FROM "StateEntry" WHERE "expiresAt" < ? ORDER BY "key" LIMIT ? FOR UPDATE SKIP LOCKED',
    );
    expect(params).toEqual([NOW, 500]);
    expect(sql).not.toMatch(/RETURNING|ON CONFLICT|::|ILIKE|NOW\(\)/i);
    expect(prisma.stateEntry.deleteMany).toHaveBeenCalledWith({
      where: { key: { in: ['a', 'b'] }, expiresAt: { lt: NOW } },
    });

    prisma.$queryRaw.mockResolvedValue([]);
    prisma.stateEntry.deleteMany.mockClear();
    await expect(repository.purgeExpired(prisma as never, NOW, 500)).resolves.toBe(0);
    expect(prisma.stateEntry.deleteMany).not.toHaveBeenCalled();
  });

  it('refuses a key longer than the MySQL key column holds before any statement, rather than store it cut short', async () => {
    const { prisma, repository } = build();
    const fits = `velocity:rule:${'a'.repeat(STATE_KEY_MAX_LENGTH - 'velocity:rule:'.length)}`;
    const tooLong = `${fits}b`;
    const stored = { value: '1', expiresAt: later(60_000) };
    prisma.$queryRaw.mockResolvedValue([locked(fits, { value: '1', expiresAt: null })]);

    await expect(repository.put(tooLong, stored)).rejects.toThrow(
      `A state key of ${STATE_KEY_MAX_LENGTH + 1} characters ("velocity:…") is longer than the ${STATE_KEY_MAX_LENGTH}`,
    );
    await expect(repository.putIfAbsent(tooLong, stored, NOW)).rejects.toThrow('is longer than');
    await expect(repository.change(['a', tooLong], NOW, () => ({ result: null }))).rejects.toThrow('is longer than');
    expect(prisma.stateEntry.createMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();

    await repository.put(fits, stored);
    await repository.change([fits], NOW, () => ({ result: null }));
    expect(prisma.stateEntry.createMany).toHaveBeenCalledTimes(2);
  });

  it('deletes keys (DEL)', async () => {
    const { prisma, repository } = build();

    await repository.remove(['a']);
    await repository.remove([]);

    expect(prisma.stateEntry.deleteMany).toHaveBeenCalledTimes(1);
    expect(prisma.stateEntry.deleteMany).toHaveBeenCalledWith({ where: { key: { in: ['a'] } } });
  });
});
