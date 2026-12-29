import { ConfigModule } from '@nestjs/config';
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
import { SharedStateModule } from './shared-state.module';

describe('SharedStateModule.forRoot', () => {
  const configured = process.env.STATE_BACKEND;

  // forRoot waits for the env to be loaded, as PlatformModule loads it first.
  beforeAll(() => ConfigModule.forRoot({ ignoreEnvFile: true }));

  afterEach(() => {
    if (configured === undefined) delete process.env.STATE_BACKEND;
    else process.env.STATE_BACKEND = configured;
  });

  const exported = [
    StateEntriesRepository,
    ExpiringKeys,
    AttemptCounter,
    PhoneOtpStore,
    DeliveryCodeStore,
    RateLimitStorage,
  ];

  it('keeps the state in Redis by default', async () => {
    delete process.env.STATE_BACKEND;

    const state = await SharedStateModule.forRoot();

    expect(state.global).toBe(true);
    expect(state.providers).toEqual([
      StateEntriesRepository,
      { provide: ExpiringKeys, useClass: RedisExpiringKeys },
      { provide: AttemptCounter, useClass: RedisAttemptCounter },
      { provide: PhoneOtpStore, useClass: RedisPhoneOtpStore },
      { provide: DeliveryCodeStore, useClass: RedisDeliveryCodeStore },
      { provide: RateLimitStorage, useClass: RedisThrottlerStorage },
    ]);
    expect(state.exports).toEqual(exported);
  });

  it('keeps it in StateEntry rows with STATE_BACKEND=database', async () => {
    process.env.STATE_BACKEND = 'database';

    const state = await SharedStateModule.forRoot();

    expect(state.providers).toEqual([
      StateEntriesRepository,
      { provide: ExpiringKeys, useClass: DatabaseExpiringKeys },
      { provide: AttemptCounter, useClass: DatabaseAttemptCounter },
      { provide: PhoneOtpStore, useClass: DatabasePhoneOtpStore },
      { provide: DeliveryCodeStore, useClass: DatabaseDeliveryCodeStore },
      { provide: RateLimitStorage, useClass: DatabaseThrottlerStorage },
    ]);
    expect(state.exports).toEqual(exported);
  });

  it('refuses an unknown backend instead of falling back to one', async () => {
    process.env.STATE_BACKEND = 'memory';

    await expect(SharedStateModule.forRoot()).rejects.toThrow('Unknown STATE_BACKEND "memory"');
  });
});
