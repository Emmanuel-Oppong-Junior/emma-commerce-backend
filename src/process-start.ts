import * as Sentry from '@sentry/nestjs';
import { NestFactory } from '@nestjs/core';
import { INestApplicationContext, Type } from '@nestjs/common';
import { ExpressAdapter, NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
import type { EventEmitter } from 'node:events';
import { createValidationPipe } from './commons/validation-pipe';
import { AppModule } from './app.module';
import { OneProcessModule } from './one-process.module';
import { WorkerModule } from './worker/worker.module';
import { LoggerService } from './commons/logger.service';
import { AllExceptionsFilter } from './commons/filters/all-exceptions.filter';
import { REQUEST_ID_HEADER } from './commons/middlewares/logger.middleware';
import { parseTrustProxy } from './config/trust-proxy';
import { ProcessRole } from './process-role';
import { Telemetry } from './telemetry';

/**
 * Starts the role's Nest application (src/main.ts): the API listening on PORT, the worker (outbox relay and queue
 * processors, health endpoints only), or with ROLE=all the API and the background work in one application.
 */
export async function startProcess(
  role: ProcessRole,
  telemetry: Telemetry | undefined,
): Promise<INestApplicationContext> {
  await telemetry?.metricsServer;
  if (role === 'worker') return startWorker();
  const app = await createApi(role === 'all' ? OneProcessModule : AppModule);
  const port = process.env.PORT ?? 3000;
  await app.listen(port);
  app
    .get(LoggerService)
    .log(
      role === 'all'
        ? `Application and background work running on port ${port}`
        : `Application running on port ${port}`,
      'Bootstrap',
    );
  return app;
}

/**
 * The API's Nest application, configured but not listening. The cPanel first start (src/cpanel/first-start.ts) passes
 * the Express adapter whose instance its own, already listening server hands requests to once the app is ready.
 */
export async function createApi(rootModule: Type, adapter?: ExpressAdapter): Promise<NestExpressApplication> {
  // The Paystack webhook signature covers the exact request bytes, so the raw body is kept next to the parsed one.
  // With an adapter (cPanel's first start) an error is thrown for the caller to report, instead of ending the process.
  const app = adapter
    ? await NestFactory.create<NestExpressApplication>(rootModule, adapter, { rawBody: true, abortOnError: false })
    : await NestFactory.create<NestExpressApplication>(rootModule, { rawBody: true });
  app.set('trust proxy', parseTrustProxy(app.get(ConfigService).getOrThrow<string>('TRUST_PROXY')));
  app.use(
    helmet({
      crossOriginEmbedderPolicy: false,
      // [CRITICAL-3] Explicit CSP directives — never rely on helmet's silent defaults in production
      contentSecurityPolicy:
        process.env.NODE_ENV === 'production'
          ? {
              directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'"],
                styleSrc: ["'self'", "'unsafe-inline'"],
                imgSrc: ["'self'", 'data:', 'https:'],
                connectSrc: ["'self'"],
                fontSrc: ["'self'"],
                objectSrc: ["'none'"],
                mediaSrc: ["'self'"],
                frameSrc: ["'none'"],
                upgradeInsecureRequests: [],
              },
            }
          : false,
      // [MED-1] HSTS — tell browsers to always use HTTPS for this domain
      strictTransportSecurity:
        process.env.NODE_ENV === 'production' ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
    }),
  );

  // [MED-5] CORS — in production ALLOWED_ORIGINS must be explicitly configured.
  // Falling back to localhost in production would silently open CORS to local dev servers.
  const isProduction = process.env.NODE_ENV === 'production';
  const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim())
    : isProduction
      ? (() => {
          throw new Error(
            '[Security] ALLOWED_ORIGINS env var must be set in production. ' +
              'Set it to a comma-separated list of allowed origins (e.g. https://yourdomain.com).',
          );
        })()
      : ['http://localhost:3000', 'http://localhost:4000', 'http://localhost:5173', 'http://localhost:3001'];

  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    // apollo-require-preflight / x-apollo-operation-name: Apollo's CSRF check requires one on GET queries (APQ, CDN).
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      REQUEST_ID_HEADER,
      'apollo-require-preflight',
      'x-apollo-operation-name',
    ],
    exposedHeaders: [REQUEST_ID_HEADER],
  });

  // Custom logger
  const logger = app.get(LoggerService);
  app.useLogger(logger);

  // Global exception filter (REST)
  app.useGlobalFilters(new AllExceptionsFilter(logger));

  // Strict validation — strip unknown props and reject extra fields
  app.useGlobalPipes(createValidationPipe());
  return app;
}

/** The worker: outbox relay and queue processors, no GraphQL/HTTP API (src/worker/worker.module.ts). */
async function startWorker(): Promise<INestApplicationContext> {
  const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: true });
  const logger = app.get(LoggerService);
  app.useLogger(logger);
  logger.log('Worker running', 'Bootstrap');
  return app;
}

const SENTRY_FLUSH_TIMEOUT_MS = 2_000;

/**
 * Graceful shutdown on SIGTERM, SIGINT or Passenger's stop: app.close() lets jobs in flight finish, then closes queues,
 * Redis and Prisma.
 */
export function closeOnSignals(app: INestApplicationContext, telemetry: Telemetry | undefined): void {
  const logger = app.get(LoggerService);
  const shutdown = async (signal: string) => {
    logger.log(`${signal} received — closing application gracefully`, 'Bootstrap');
    await app.close();
    await telemetry?.sdk.shutdown();
    await Sentry.close(SENTRY_FLUSH_TIMEOUT_MS);
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  // Passenger (cPanel, ADR-0019) stops a process by ending its stdin. Its loader then emits 'exit' on this global when
  // the application listens for it, and otherwise calls process.exit(0) at once, cutting off the jobs in flight.
  const passenger = (globalThis as { PhusionPassenger?: EventEmitter }).PhusionPassenger;
  passenger?.once('exit', () => void shutdown('Passenger exit'));
}
