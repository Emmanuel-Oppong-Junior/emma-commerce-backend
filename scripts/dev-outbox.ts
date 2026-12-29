import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Redis } from 'ioredis';
import { DEV_OUTBOX_CAPACITY, devOutboxEnabled, readDevOutbox } from '../src/notifications/dev-outbox/dev-outbox';
import { selectStateBackend } from '../src/config/state-backend';

// Prints the SMS and emails kept in the dev outbox (no SMS/email provider configured), newest first.
// Usage: npm run dev:outbox -- [--to <E.164 phone or email>] [--first <n>] [--json]
async function main(): Promise<void> {
  if (existsSync('.env')) process.loadEnvFile('.env');
  if (!devOutboxEnabled(process.env.NODE_ENV)) throw new Error('The dev outbox does not exist in production');
  if (selectStateBackend(process.env.STATE_BACKEND) === 'database') {
    throw new Error('The dev outbox needs Redis, so it is off with STATE_BACKEND=database');
  }
  const { values } = parseArgs({
    options: { to: { type: 'string' }, first: { type: 'string', default: '20' }, json: { type: 'boolean' } },
  });
  const first = Number(values.first);
  if (!Number.isInteger(first) || first < 1 || first > DEV_OUTBOX_CAPACITY) {
    throw new Error(`--first must be 1 to ${DEV_OUTBOX_CAPACITY}, got "${values.first}"`);
  }
  const redis = new Redis({
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6379),
    password: process.env.REDIS_PASSWORD,
    db: Number(process.env.REDIS_DB ?? 0),
    lazyConnect: true,
    maxRetriesPerRequest: 1,
  });
  try {
    await redis.connect();
    const messages = await readDevOutbox(redis, { to: values.to, first });
    if (values.json) {
      console.log(JSON.stringify(messages, null, 2));
      return;
    }
    if (messages.length === 0) console.log('The dev outbox is empty.');
    for (const message of messages) {
      console.log(`--- ${message.capturedAt} ${message.channel} ${message.template} -> ${message.to}`);
      if (message.subject) console.log(`Subject: ${message.subject}`);
      console.log(message.text);
    }
  } finally {
    redis.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
