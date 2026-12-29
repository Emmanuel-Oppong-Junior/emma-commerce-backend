import '../helpers/no-redis-env';
import { INestApplication, INestApplicationContext } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { createHash } from 'node:crypto';
import { Socket } from 'node:net';
import { AddressInfo } from 'node:net';
import * as request from 'supertest';
import { REDIS_CLIENT } from '../../src/redis/redis.module';
import { RateLimitStorage } from '../../src/commons/throttler/rate-limit-storage';
import { DatabaseThrottlerStorage } from '../../src/commons/throttler/database-throttler.storage';
import { BackgroundJobs } from '../../src/jobs/background-jobs';
import { JobQueue } from '../../src/jobs/job-queues';
import { MaintenanceJob } from '../../src/worker/maintenance-jobs';
import { createTestApp } from '../helpers/app.helper';
import { createTestWorker, jobState } from '../helpers/worker.helper';
import { gqlRequest } from '../helpers/graphql.helper';
import { setTimeout as sleep } from 'node:timers/promises';

type Destination = { host: string; port: number } | { path: string };

/** Where a Socket.connect call goes: (options), (port, host), (path), or net.connect's normalized [options, cb]. */
function destinationOf(args: unknown[]): Destination {
  const [first, second] = args;
  if (Array.isArray(first)) return destinationOf(first);
  if (typeof first === 'string' && !/^\d+$/.test(first)) return { path: first };
  if (typeof first === 'object' && first !== null) {
    const options = first as { host?: string; port?: number | string; path?: string };
    if (options.path) return { path: options.path };
    return { host: options.host ?? 'localhost', port: Number(options.port) };
  }
  return { host: typeof second === 'string' ? second : 'localhost', port: Number(first) };
}

function databaseAddress(): { host: string; port: number } {
  const url = new URL(process.env.DATABASE_URL!);
  return { host: url.hostname, port: Number(url.port || (url.protocol.startsWith('postgres') ? 5432 : 3306)) };
}

// ADR-0019 rule 4 (P12-R.3): with STATE_BACKEND=database and no Redis setting at all, the API and the worker start,
// serve, count, cache and run jobs while every TCP connection the process opens goes to the database or to the test's
// own HTTP server.
describe('No Redis with STATE_BACKEND=database (e2e)', () => {
  const destinations: Destination[] = [];
  // supertest listens on a new ephemeral port for each request.
  const serverPorts = new Set<number>();
  const connect = Socket.prototype.connect;
  let app: INestApplication;
  let worker: INestApplicationContext;

  beforeAll(async () => {
    Socket.prototype.connect = function (this: Socket, ...args: unknown[]) {
      destinations.push(destinationOf(args));
      return (connect as (...a: unknown[]) => Socket).apply(this, args);
    } as typeof Socket.prototype.connect;
    // The run's own rate limits, which the other suites turn off.
    ({ app } = await createTestApp((builder) =>
      builder.overrideProvider(ThrottlerStorage).useFactory({
        factory: (storage: RateLimitStorage) => storage,
        inject: [RateLimitStorage],
      }),
    ));
    worker = await createTestWorker();
    const server = app.getHttpServer();
    server.on('listening', () => serverPorts.add((server.address() as AddressInfo).port));
  });

  afterAll(async () => {
    await worker?.close();
    await app?.close();
    Socket.prototype.connect = connect;
  });

  it('starts without REDIS_HOST and provides no Redis client to either role', () => {
    expect(process.env.REDIS_HOST).toBeUndefined();
    expect(() => app.get(REDIS_CLIENT)).toThrow();
    expect(() => worker.get(REDIS_CLIENT)).toThrow();
    expect(app.get(RateLimitStorage)).toBeInstanceOf(DatabaseThrottlerStorage);
  });

  it('is ready on the database alone', async () => {
    const ready = await request(app.getHttpServer()).get('/health/ready').expect(200);

    expect(ready.body).toMatchObject({ status: 'ok', details: { database: { status: 'up' } } });
    expect(ready.body.details).not.toHaveProperty('redis');
  });

  it('answers GraphQL with rate limits, sign-in counters, feature switches and persisted queries', async () => {
    const features = await gqlRequest(app, '{ storeFeatures { key enabled } }').expect(200);
    expect(features.body.errors).toBeUndefined();
    const signIn = await gqlRequest(app, 'mutation ($input: SignInInput!) { signIn(input: $input) { accessToken } }', {
      input: { email: 'nobody@example.com', password: 'Wrong-pass1!' },
    }).expect(200);
    expect(signIn.body.errors[0].extensions.code).toBe('UNAUTHENTICATED');

    const query = '{ storeFeatures { key } }';
    const persisted = { persistedQuery: { version: 1, sha256Hash: createHash('sha256').update(query).digest('hex') } };
    await request(app.getHttpServer()).post('/graphql').send({ query, extensions: persisted }).expect(200);
    const byHash = await request(app.getHttpServer())
      .get('/graphql')
      .query({ extensions: JSON.stringify(persisted) })
      .set('apollo-require-preflight', 'true')
      .expect(200);
    expect(byHash.body.errors).toBeUndefined();
    expect(byHash.body.data.storeFeatures.length).toBeGreaterThan(0);
  });

  it('runs a job in the worker', async () => {
    const jobId = await worker.get(BackgroundJobs).add(JobQueue.MAINTENANCE, MaintenanceJob.PurgeExpiredState, {});
    const deadline = Date.now() + 15_000;
    while ((await jobState(worker, JobQueue.MAINTENANCE, jobId)) !== 'completed') {
      if (Date.now() > deadline) throw new Error('The purge job did not complete');
      await sleep(100);
    }
  });

  it('opened no connection but to the database and its own HTTP server', async () => {
    const database = databaseAddress();
    const elsewhere = destinations.filter(
      (destination) =>
        'path' in destination ||
        !(
          (destination.host === database.host && destination.port === database.port) ||
          (serverPorts.has(destination.port) && ['127.0.0.1', '::1', 'localhost'].includes(destination.host))
        ),
    );

    expect(destinations.length).toBeGreaterThan(0);
    expect(serverPorts.size).toBeGreaterThan(0);
    expect(elsewhere).toEqual([]);
  });
});
