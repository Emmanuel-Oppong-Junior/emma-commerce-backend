// instrument.ts's first import, before Sentry and telemetry start. Native bcrypt runs on the libuv threadpool, 4 threads by default, so password requests
// queued behind each other (UAT-133). libuv reads UV_THREADPOOL_SIZE once, when the pool first runs work.
import { availableParallelism } from 'node:os';
import { threadpoolSize } from './threadpool-size';

process.env.UV_THREADPOOL_SIZE = threadpoolSize(process.env.UV_THREADPOOL_SIZE, availableParallelism());
