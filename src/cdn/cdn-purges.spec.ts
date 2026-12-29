import { ConfigModule } from '@nestjs/config';
import { Redis } from 'ioredis';
import { JobQueue } from '../jobs/job-queues';
import { BackgroundJobs } from '../jobs/background-jobs';
import { CdnPurger } from './cdn-purger';
import { CDN_FLUSH_JOB, CdnPurges, DisabledCdnPurges, PENDING_PURGES_KEY, RedisCdnPurges } from './cdn-purges';
import { CdnModule } from './cdn.module';
import { PURGE_WINDOW_MS } from './purge-plan';

describe('RedisCdnPurges', () => {
  const redis = { sadd: jest.fn(), spop: jest.fn() };
  const jobs = { add: jest.fn() };
  const purger: jest.Mocked<CdnPurger> = { purge: jest.fn() };
  const purges = new RedisCdnPurges(redis as unknown as Redis, jobs as unknown as BackgroundJobs, purger);

  beforeEach(() => jest.resetAllMocks());

  describe('enqueue', () => {
    it('adds the change keys to the pending set and schedules the window flush once', async () => {
      await purges.enqueue({ reason: 'product', ids: ['p1'] });

      expect(redis.sadd).toHaveBeenCalledWith(
        PENDING_PURGES_KEY,
        'product|product:p1',
        'product|products',
        'product|slugs',
      );
      expect(jobs.add).toHaveBeenCalledWith(
        JobQueue.MAINTENANCE,
        CDN_FLUSH_JOB,
        {},
        expect.objectContaining({
          delay: expect.any(Number),
          deduplication: { id: CDN_FLUSH_JOB, ttl: PURGE_WINDOW_MS },
        }),
      );
      const [, , , options] = jobs.add.mock.calls[0];
      expect(options.delay).toBeGreaterThan(PURGE_WINDOW_MS);
    });

    it('purges everything for a change with too many ids to list', async () => {
      await purges.enqueue({ reason: 'stock', ids: null });
      expect(redis.sadd).toHaveBeenCalledWith(PENDING_PURGES_KEY, 'stock|catalogue');
    });

    it.each([undefined, {}, { reason: 'nonsense', ids: [] }, { reason: 'product', ids: [1] }, { reason: 'product' }])(
      'refuses a malformed payload (%j) without touching the pending set',
      async (payload) => {
        await expect(purges.enqueue(payload)).rejects.toThrow('Malformed catalogue.changed.v1 payload');
        expect(redis.sadd).not.toHaveBeenCalled();
      },
    );
  });

  describe('flush', () => {
    it('purges the coalesced keys of everything pending', async () => {
      redis.spop
        .mockResolvedValueOnce(['product|product:p1', 'stock|product:p1', 'product|products'])
        .mockResolvedValueOnce([]);

      await purges.flush();

      expect(purger.purge).toHaveBeenCalledTimes(1);
      expect(purger.purge).toHaveBeenCalledWith({ keys: ['product:p1', 'products'], reasons: ['product', 'stock'] });
    });

    it('does nothing when nothing is pending', async () => {
      redis.spop.mockResolvedValueOnce([]);
      await purges.flush();
      expect(purger.purge).not.toHaveBeenCalled();
    });

    it('puts the keys back when the purge fails, so the retry sends them', async () => {
      redis.spop.mockResolvedValueOnce(['product|product:p1']);
      purger.purge.mockRejectedValueOnce(new Error('CDN down'));

      await expect(purges.flush()).rejects.toThrow('CDN down');
      expect(redis.sadd).toHaveBeenCalledWith(PENDING_PURGES_KEY, 'product|product:p1');
    });
  });
});

describe('CDN purges with STATE_BACKEND=database (ADR-0019 rule 4)', () => {
  const configured = process.env.STATE_BACKEND;

  beforeAll(() => ConfigModule.forRoot({ ignoreEnvFile: true }));

  afterEach(() => {
    if (configured === undefined) delete process.env.STATE_BACKEND;
    else process.env.STATE_BACKEND = configured;
  });

  it.each([
    [undefined, RedisCdnPurges],
    ['database', DisabledCdnPurges],
  ])('STATE_BACKEND=%s purges through %p', async (backend, purges) => {
    if (backend === undefined) delete process.env.STATE_BACKEND;
    else process.env.STATE_BACKEND = backend;

    const cdn = await CdnModule.forRoot();

    expect(cdn.providers).toContainEqual({ provide: CdnPurges, useClass: purges });
  });

  it('drops catalogue changes and has nothing to flush', async () => {
    const purges: CdnPurges = new DisabledCdnPurges();

    await expect(purges.enqueue({ reason: 'product', ids: ['p1'] })).resolves.toBeUndefined();
    await expect(purges.flush()).resolves.toBeUndefined();
  });
});
