import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { REDIS_CLIENT } from '../../redis/redis.module';

export const DEV_OUTBOX_KEY = 'dev-outbox:v1';
export const DEV_OUTBOX_CAPACITY = 200;
const DEV_OUTBOX_TTL_SECONDS = 7 * 24 * 60 * 60;
export const DEV_OUTBOX_DISABLED = 'DEV_OUTBOX_DISABLED';

export interface DevOutboxMessage {
  id: string;
  notificationId: string;
  channel: 'EMAIL' | 'SMS';
  template: string;
  to: string;
  /** Email only. */
  subject: string | null;
  /** The SMS text, or the email's plain-text part: codes and links as the customer would get them. */
  text: string;
  capturedAt: string;
}

export interface DevOutboxFilter {
  /** Exact recipient: E.164 phone or email address. */
  to?: string | null;
  first: number;
}

export type CapturedMessage = Omit<DevOutboxMessage, 'id' | 'capturedAt'>;

export function devOutboxEnabled(nodeEnv: string | undefined): boolean {
  return nodeEnv !== 'production';
}

/** Newest first. Shared by the staff query and `npm run dev:outbox`, which reads Redis directly. */
export async function readDevOutbox(redis: Redis, { to, first }: DevOutboxFilter): Promise<DevOutboxMessage[]> {
  const raw = await redis.lrange(DEV_OUTBOX_KEY, 0, DEV_OUTBOX_CAPACITY - 1);
  return raw
    .map((entry) => JSON.parse(entry) as DevOutboxMessage)
    .filter((message) => !to || message.to === to)
    .slice(0, first);
}

/**
 * Outside production, the SMS and emails that no provider could send (no Hubtel or Resend credentials) are kept here,
 * the latest 200 for 7 days, so OTPs, delivery codes and email links can be read on a developer machine.
 */
export abstract class DevOutbox {
  /** Keeps the message where the outbox is on; returns whether it was kept. */
  abstract capture(message: CapturedMessage, now?: Date): Promise<boolean>;
  abstract list(filter: DevOutboxFilter): Promise<DevOutboxMessage[]>;
}

/** A Redis list. Production never writes or reads it. */
@Injectable()
export class RedisDevOutbox extends DevOutbox {
  private readonly enabled: boolean;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    config: ConfigService,
  ) {
    super();
    this.enabled = devOutboxEnabled(config.get<string>('NODE_ENV'));
  }

  async capture(message: CapturedMessage, now = new Date()): Promise<boolean> {
    if (!this.enabled) return false;
    const entry: DevOutboxMessage = { id: randomUUID(), ...message, capturedAt: now.toISOString() };
    const results = await this.redis
      .multi()
      .lpush(DEV_OUTBOX_KEY, JSON.stringify(entry))
      .ltrim(DEV_OUTBOX_KEY, 0, DEV_OUTBOX_CAPACITY - 1)
      .expire(DEV_OUTBOX_KEY, DEV_OUTBOX_TTL_SECONDS)
      .exec();
    const failure = results?.find(([error]) => error)?.[0];
    if (failure) throw failure;
    return true;
  }

  async list(filter: DevOutboxFilter): Promise<DevOutboxMessage[]> {
    if (!this.enabled) {
      throw new ForbiddenException({
        message: 'The dev outbox is not available in production',
        extensions: { reason: DEV_OUTBOX_DISABLED },
      });
    }
    return readDevOutbox(this.redis, filter);
  }
}

/**
 * With STATE_BACKEND=database (ADR-0019 rule 4) there is no dev outbox: it needs Redis. A message no provider sent is
 * only marked SKIPPED (NOT_CONFIGURED), and reading the outbox is refused.
 */
@Injectable()
export class DisabledDevOutbox extends DevOutbox {
  capture(): Promise<boolean> {
    return Promise.resolve(false);
  }

  list(): Promise<DevOutboxMessage[]> {
    return Promise.reject(
      new ForbiddenException({
        message: 'The dev outbox needs Redis, so it is off with STATE_BACKEND=database',
        extensions: { reason: DEV_OUTBOX_DISABLED },
      }),
    );
  }
}
