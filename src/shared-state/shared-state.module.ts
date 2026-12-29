import { DynamicModule, Module } from '@nestjs/common';
import { loadedStateBackend } from '../config/state-backend';
import { AttemptCounter, RedisAttemptCounter } from '../iam/attempts/attempt-counter';
import { DatabaseAttemptCounter } from '../iam/attempts/database-attempt-counter';
import { PhoneOtpStore, RedisPhoneOtpStore } from '../phone-verification/phone-otp.store';
import { DatabasePhoneOtpStore } from '../phone-verification/database-phone-otp.store';
import { DeliveryCodeStore, RedisDeliveryCodeStore } from '../delivery/code/delivery-code-store';
import { DatabaseDeliveryCodeStore } from '../delivery/code/database-delivery-code-store';
import { RateLimitStorage } from '../commons/throttler/rate-limit-storage';
import { RedisThrottlerStorage } from '../commons/throttler/redis-throttler.storage';
import { DatabaseThrottlerStorage } from '../commons/throttler/database-throttler.storage';
import { ExpiringKeys } from './expiring-keys';
import { RedisExpiringKeys } from './redis-expiring-keys';
import { DatabaseExpiringKeys } from './database/database-expiring-keys';
import { StateEntriesRepository } from './database/state-entries.repository';

/**
 * The short-lived state every process shares (session revocations, step-up verifications, SMS and delivery codes,
 * attempt, velocity and rate-limit counters, alert and sent markers, funnel counters): in Redis, or StateEntry rows
 * with STATE_BACKEND=database (ADR-0019 rule 4). Both roles import it through the platform module.
 */
@Module({})
export class SharedStateModule {
  /** The choice is made once, with no fallback. */
  static async forRoot(): Promise<DynamicModule> {
    const database = (await loadedStateBackend()) === 'database';
    return {
      module: SharedStateModule,
      global: true,
      providers: [
        // In both modes: the purge job runs with Redis too, and finds the table empty.
        StateEntriesRepository,
        { provide: ExpiringKeys, useClass: database ? DatabaseExpiringKeys : RedisExpiringKeys },
        { provide: AttemptCounter, useClass: database ? DatabaseAttemptCounter : RedisAttemptCounter },
        { provide: PhoneOtpStore, useClass: database ? DatabasePhoneOtpStore : RedisPhoneOtpStore },
        { provide: DeliveryCodeStore, useClass: database ? DatabaseDeliveryCodeStore : RedisDeliveryCodeStore },
        { provide: RateLimitStorage, useClass: database ? DatabaseThrottlerStorage : RedisThrottlerStorage },
      ],
      exports: [
        StateEntriesRepository,
        ExpiringKeys,
        AttemptCounter,
        PhoneOtpStore,
        DeliveryCodeStore,
        RateLimitStorage,
      ],
    };
  }
}
