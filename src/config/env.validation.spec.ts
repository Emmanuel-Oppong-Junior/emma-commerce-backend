import { randomBytes } from 'node:crypto';
import { envValidationSchema } from './env.validation';

// Same options @nestjs/config applies when validationOptions sets only abortEarly.
const validate = (env: Record<string, string | undefined>) =>
  envValidationSchema.validate(env, { abortEarly: false, allowUnknown: true });

const baseEnv = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/emma',
  JWT_SECRET: 'a3f1c9e07b5d42e8a6c1f0b9d7e2a4c5b8f3e6d1',
  JWT_REFRESH_SECRET: 'b7e2d4f6a8c0e1b3d5f7a9c2e4b6d8f0a1c3e5b7',
  JWT_RESET_SECRET: 'c9d1e3f5a7b9c2d4e6f8a0b1c3d5e7f9a2b4c6d8',
  JWT_TOKEN_AUDIENCE: 'emma-commerce',
  JWT_TOKEN_ISSUER: 'emma-commerce',
  GOOGLE_CLIENT_ID: 'google-client-id',
  GOOGLE_CLIENT_SECRET: 'GOCSPX-k2j4h6g8f0d2s4a6',
  FACEBOOK_APP_ID: '1234567890',
  FACEBOOK_APP_SECRET: 'f0e9d8c7b6a5f4e3d2c1b0a9',
  PAYSTACK_SECRET_KEY: 'sk_live_9f8e7d6c5b4a3f2e1d0c',
  CLOUDINARY_CLOUD_NAME: 'emma-cloud',
  CLOUDINARY_API_KEY: '123456789012345',
  CLOUDINARY_API_SECRET: 'Zx9Yw8Vu7Ts6Rq5Po4Nm3Lk2',
  REDIS_HOST: 'localhost',
  MFA_ENCRYPTION_KEY: 'ab'.repeat(32),
  PAYMENT_CONFIG_ENCRYPTION_KEY: 'cd'.repeat(32),
};

const productionEnv = {
  ...baseEnv,
  NODE_ENV: 'production',
  ALLOWED_ORIGINS: 'https://shop.example.com',
  REDIS_HOST: 'redis.internal',
  MFA_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  PAYMENT_CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  RESEND_API_KEY: 're_unit_provider_value',
  RESEND_FROM_EMAIL: 'orders@shop.example.com',
  FRONTEND_URL: 'https://shop.example.com',
};

const messageOf = (env: Record<string, string | undefined>) => validate(env).error?.message ?? '';

describe('envValidationSchema', () => {
  describe('NODE_ENV', () => {
    it('rejects an unset NODE_ENV instead of defaulting to development', () => {
      expect(messageOf(baseEnv)).toContain('NODE_ENV is required');
    });

    it('rejects an unknown NODE_ENV', () => {
      expect(messageOf({ ...baseEnv, NODE_ENV: 'prod' })).toContain('"NODE_ENV" must be one of');
    });

    it.each(['development', 'test'])('accepts %s without ALLOWED_ORIGINS', (nodeEnv) => {
      const { error, value } = validate({ ...baseEnv, NODE_ENV: nodeEnv });
      expect(error).toBeUndefined();
      expect(value.NODE_ENV).toBe(nodeEnv);
    });
  });

  describe('DATABASE_URL', () => {
    it.each([
      'postgresql://shop:pass@localhost:5432/emma',
      'postgres://shop@db/emma',
      'mysql://shop:pass@localhost:3306/emma',
      'mariadb://shop:pass@localhost/emma',
    ])('accepts %s', (url) => {
      expect(validate({ ...baseEnv, NODE_ENV: 'development', DATABASE_URL: url }).error).toBeUndefined();
    });

    it('refuses another database without echoing the URL, which holds the password', () => {
      const message = messageOf({
        ...baseEnv,
        NODE_ENV: 'development',
        DATABASE_URL: 'sqlserver://sa:hunter2@db/emma',
      });
      expect(message).toBe('"DATABASE_URL" must start with postgresql://, postgres://, mysql://, mariadb://');
    });
  });

  describe('Redis', () => {
    it.each(['development', 'test', 'production'])('requires REDIS_HOST when NODE_ENV=%s', (nodeEnv) => {
      const env = { ...productionEnv, NODE_ENV: nodeEnv, REDIS_HOST: undefined };
      expect(messageOf(env)).toContain('"REDIS_HOST" is required');
    });

    it('defaults REDIS_PORT to 6379 and REDIS_DB to 0', () => {
      const { value } = validate({ ...baseEnv, NODE_ENV: 'test' });
      expect(value).toMatchObject({ REDIS_PORT: 6379, REDIS_DB: 0 });
    });

    it.each(['16', '-1', '1.5', 'one'])('rejects REDIS_DB=%s', (db) => {
      expect(messageOf({ ...baseEnv, NODE_ENV: 'test', REDIS_DB: db })).toContain('"REDIS_DB"');
    });

    it('requires REDIS_HOST with STATE_BACKEND=redis', () => {
      const env = { ...baseEnv, NODE_ENV: 'test', STATE_BACKEND: 'redis', REDIS_HOST: undefined };
      expect(messageOf(env)).toContain('"REDIS_HOST" is required');
    });

    it.each(['development', 'test', 'production'])(
      'needs no Redis settings with STATE_BACKEND=database (NODE_ENV=%s)',
      (nodeEnv) => {
        const env = { ...productionEnv, NODE_ENV: nodeEnv, STATE_BACKEND: 'database', REDIS_HOST: undefined };
        expect(validate(env).error).toBeUndefined();
      },
    );
  });

  describe('STATE_BACKEND', () => {
    it('defaults to redis', () => {
      expect(validate({ ...baseEnv, NODE_ENV: 'test' }).value.STATE_BACKEND).toBe('redis');
    });

    it('accepts database', () => {
      expect(validate({ ...baseEnv, NODE_ENV: 'test', STATE_BACKEND: 'database' }).error).toBeUndefined();
    });

    it('rejects an unknown backend', () => {
      expect(messageOf({ ...baseEnv, NODE_ENV: 'test', STATE_BACKEND: 'postgres' })).toContain(
        '"STATE_BACKEND" must be one of [redis, database]',
      );
    });
  });

  describe('TRUST_PROXY', () => {
    it('defaults to loopback', () => {
      expect(validate({ ...baseEnv, NODE_ENV: 'test' }).value.TRUST_PROXY).toBe('loopback');
    });

    it.each(['1', '0', '10.0.0.0/8, loopback', '2001:db8::1'])('accepts %s', (trustProxy) => {
      expect(validate({ ...baseEnv, NODE_ENV: 'test', TRUST_PROXY: trustProxy }).error).toBeUndefined();
    });

    it.each(['true', '11', '10.0.0.0/33', 'proxy.internal', ''])('rejects %s', (trustProxy) => {
      expect(messageOf({ ...baseEnv, NODE_ENV: 'test', TRUST_PROXY: trustProxy })).toContain('TRUST_PROXY');
    });
  });

  describe('development and test', () => {
    it('allows placeholder-looking and reused secrets outside production', () => {
      const env = {
        ...baseEnv,
        NODE_ENV: 'development',
        JWT_SECRET: 'change-me-to-a-random-256-bit-secret',
        JWT_REFRESH_SECRET: 'change-me-to-a-random-256-bit-secret',
        GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
      };
      expect(validate(env).error).toBeUndefined();
    });
  });

  describe('production', () => {
    it('accepts a complete production configuration', () => {
      expect(validate(productionEnv).error).toBeUndefined();
    });

    it.each(['REDIS_HOST', 'ALLOWED_ORIGINS'])('requires %s', (key) => {
      expect(messageOf({ ...productionEnv, [key]: undefined })).toContain(`"${key}" is required`);
    });

    it.each([
      ['JWT_SECRET', 'change-me-to-a-random-256-bit-secret'],
      ['JWT_REFRESH_SECRET', 'changeme-changeme-changeme-changeme'],
      ['JWT_RESET_SECRET', 'your-reset-secret-at-least-32-characters'],
      ['JWT_SECRET', 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'],
      ['JWT_SECRET', 'replace_me_with_a_long_random_string_now'],
      ['PAYSTACK_SECRET_KEY', 'sk_live_xxx'],
      ['GOOGLE_CLIENT_SECRET', 'Secret'],
      ['CLOUDINARY_API_SECRET', 'placeholder'],
      ['RESEND_API_KEY', 'your_resend_api_key'],
      ['REDIS_PASSWORD', 'password'],
    ])('rejects a placeholder %s and names the key', (key, value) => {
      const message = messageOf({ ...productionEnv, [key]: value });
      expect(message).toContain('Placeholder secret values are not allowed in production');
      expect(message).toContain(key);
      expect(message).not.toContain(value);
    });

    it('does not mistake random secrets containing "xxx" for placeholders', () => {
      expect(validate({ ...productionEnv, JWT_SECRET: 'Qm9xxxZk3LpT8vR2nW6yH1cB4dF7gJ0sA5eK' }).error).toBeUndefined();
    });

    it.each(['ab'.repeat(32), '0123456789abcdef'.repeat(4), '0'.repeat(64)])(
      'rejects an MFA_ENCRYPTION_KEY made of a repeated unit (%s)',
      (value) => {
        const message = messageOf({ ...productionEnv, MFA_ENCRYPTION_KEY: value });
        expect(message).toContain('Placeholder secret values are not allowed in production: MFA_ENCRYPTION_KEY');
      },
    );

    it('rejects JWT secrets reused across access, refresh and reset tokens', () => {
      const message = messageOf({ ...productionEnv, JWT_RESET_SECRET: productionEnv.JWT_SECRET });
      expect(message).toContain('JWT_SECRET, JWT_REFRESH_SECRET, JWT_RESET_SECRET must all be different in production');
    });
  });

  describe('MFA_ENCRYPTION_KEY', () => {
    it('is required in every environment', () => {
      expect(messageOf({ ...baseEnv, NODE_ENV: 'test', MFA_ENCRYPTION_KEY: undefined })).toContain(
        '"MFA_ENCRYPTION_KEY" is required',
      );
    });

    it.each(['abc', 'g'.repeat(64), 'ab'.repeat(33)])('rejects %s, which is not 32 bytes of hex', (value) => {
      expect(messageOf({ ...baseEnv, NODE_ENV: 'test', MFA_ENCRYPTION_KEY: value })).toContain(
        'MFA_ENCRYPTION_KEY must be 64 hexadecimal characters (32 bytes)',
      );
    });

    it('accepts a repeated-unit key outside production', () => {
      expect(validate({ ...baseEnv, NODE_ENV: 'development' }).error).toBeUndefined();
    });
  });

  describe('PAYMENT_CONFIG_ENCRYPTION_KEY', () => {
    it('is required in every environment', () => {
      expect(messageOf({ ...baseEnv, NODE_ENV: 'test', PAYMENT_CONFIG_ENCRYPTION_KEY: undefined })).toContain(
        '"PAYMENT_CONFIG_ENCRYPTION_KEY" is required',
      );
    });

    it.each(['abc', 'g'.repeat(64), 'ab'.repeat(33)])('rejects %s, which is not 32 bytes of hex', (value) => {
      expect(messageOf({ ...baseEnv, NODE_ENV: 'test', PAYMENT_CONFIG_ENCRYPTION_KEY: value })).toContain(
        'PAYMENT_CONFIG_ENCRYPTION_KEY must be 64 hexadecimal characters (32 bytes)',
      );
    });

    it.each(['ef'.repeat(32), '0123456789abcdef'.repeat(4)])(
      'rejects a key made of a repeated unit in production (%s)',
      (value) => {
        const message = messageOf({ ...productionEnv, PAYMENT_CONFIG_ENCRYPTION_KEY: value });
        expect(message).toContain(
          'Placeholder secret values are not allowed in production: PAYMENT_CONFIG_ENCRYPTION_KEY',
        );
        expect(message).not.toContain(value);
      },
    );

    it('must differ from MFA_ENCRYPTION_KEY in production, whatever the letter case', () => {
      const message = messageOf({
        ...productionEnv,
        PAYMENT_CONFIG_ENCRYPTION_KEY: productionEnv.MFA_ENCRYPTION_KEY.toUpperCase(),
      });
      expect(message).toContain('MFA_ENCRYPTION_KEY and PAYMENT_CONFIG_ENCRYPTION_KEY must be different in production');
    });

    it('may equal MFA_ENCRYPTION_KEY outside production', () => {
      const env = { ...baseEnv, NODE_ENV: 'development', PAYMENT_CONFIG_ENCRYPTION_KEY: baseEnv.MFA_ENCRYPTION_KEY };
      expect(validate(env).error).toBeUndefined();
    });
  });

  describe('PAYSTACK_SECRET_KEY', () => {
    it.each(['test', 'production'])(
      'is optional when NODE_ENV=%s (the store may hold its own Paystack keys)',
      (env) => {
        expect(validate({ ...productionEnv, NODE_ENV: env, PAYSTACK_SECRET_KEY: undefined }).error).toBeUndefined();
      },
    );
  });

  describe('Hubtel SMS', () => {
    const hubtel = {
      HUBTEL_CLIENT_ID: 'hubtel-client',
      HUBTEL_CLIENT_SECRET: 'hubtel-unit-client-secret',
      HUBTEL_SENDER_ID: 'EmmaShop',
    };

    it('is optional in every environment', () => {
      expect(validate({ ...productionEnv }).error).toBeUndefined();
    });

    it('accepts all three variables', () => {
      expect(validate({ ...productionEnv, ...hubtel }).error).toBeUndefined();
    });

    it.each(['HUBTEL_CLIENT_ID', 'HUBTEL_CLIENT_SECRET', 'HUBTEL_SENDER_ID'])('refuses a set without %s', (missing) => {
      const env = { ...baseEnv, NODE_ENV: 'test', ...hubtel, [missing]: undefined };
      expect(messageOf(env)).toContain('contains [');
    });

    it('refuses a sender id longer than 11 characters', () => {
      const env = { ...baseEnv, NODE_ENV: 'test', ...hubtel, HUBTEL_SENDER_ID: 'EmmaCommerceShop' };
      expect(messageOf(env)).toContain('HUBTEL_SENDER_ID must be 1 to 11 letters');
    });

    it('refuses a placeholder client secret in production', () => {
      expect(messageOf({ ...productionEnv, ...hubtel, HUBTEL_CLIENT_SECRET: 'change-me' })).toContain(
        'HUBTEL_CLIENT_SECRET',
      );
    });
  });

  describe('Cloudinary', () => {
    const withoutCloudinary = {
      CLOUDINARY_CLOUD_NAME: undefined,
      CLOUDINARY_API_KEY: undefined,
      CLOUDINARY_API_SECRET: undefined,
    };

    it.each(['development', 'test'])('is optional in %s (uploads use the placeholder stub)', (nodeEnv) => {
      expect(validate({ ...baseEnv, NODE_ENV: nodeEnv, ...withoutCloudinary }).error).toBeUndefined();
    });

    it.each(['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'])(
      'requires %s in production',
      (key) => {
        expect(messageOf({ ...productionEnv, [key]: undefined })).toContain(`"${key}" is required`);
      },
    );

    it.each(['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'])(
      'refuses a set without %s outside production',
      (missing) => {
        expect(messageOf({ ...baseEnv, NODE_ENV: 'development', [missing]: undefined })).toContain('contains [');
      },
    );
  });

  describe('email and frontend links', () => {
    it.each(['RESEND_API_KEY', 'RESEND_FROM_EMAIL', 'FRONTEND_URL'])('requires %s in production', (key) => {
      expect(messageOf({ ...productionEnv, [key]: undefined })).toContain(`"${key}" is required`);
    });

    it.each(['development', 'test'])('runs without an email provider in %s, with a local frontend URL', (nodeEnv) => {
      const { error, value } = validate({ ...baseEnv, NODE_ENV: nodeEnv });
      expect(error).toBeUndefined();
      expect(value.FRONTEND_URL).toBe('http://localhost:3001');
    });

    it('refuses a Resend key without a sender address (there is no default sender)', () => {
      const env = { ...baseEnv, NODE_ENV: 'development', RESEND_API_KEY: 're_dev_value' };
      expect(messageOf(env)).toContain('missing required peer "RESEND_FROM_EMAIL"');
    });

    it('requires an https frontend URL in production and refuses a long one', () => {
      expect(messageOf({ ...productionEnv, FRONTEND_URL: 'http://shop.example.com' })).toContain('"FRONTEND_URL"');
      expect(
        messageOf({ ...baseEnv, NODE_ENV: 'development', FRONTEND_URL: `https://${'a'.repeat(100)}.example.com` }),
      ).toContain('"FRONTEND_URL"');
    });
  });

  describe('ROLE', () => {
    it('defaults to api', () => {
      expect(validate({ ...baseEnv, NODE_ENV: 'test' }).value.ROLE).toBe('api');
    });

    it('accepts worker', () => {
      expect(validate({ ...baseEnv, NODE_ENV: 'test', ROLE: 'worker' }).error).toBeUndefined();
    });

    it('rejects an unknown role', () => {
      expect(messageOf({ ...baseEnv, NODE_ENV: 'test', ROLE: 'scheduler' })).toContain('"ROLE" must be one of');
    });
  });

  describe('tracing', () => {
    it('accepts a valid tracing configuration', () => {
      const env = {
        ...baseEnv,
        NODE_ENV: 'development',
        OTEL_ENABLED: 'true',
        OTEL_SERVICE_NAME: 'emma-commerce-backend',
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel-collector:4318/v1/traces',
      };
      expect(validate(env).error).toBeUndefined();
    });

    it.each(['yes', '1', 'TRUE'])('rejects OTEL_ENABLED=%s, which tracing.ts would silently ignore', (flag) => {
      expect(messageOf({ ...baseEnv, NODE_ENV: 'development', OTEL_ENABLED: flag })).toContain('"OTEL_ENABLED"');
    });

    it('rejects an OTEL_EXPORTER_OTLP_ENDPOINT that is not an http(s) URI', () => {
      expect(
        messageOf({ ...baseEnv, NODE_ENV: 'development', OTEL_EXPORTER_OTLP_ENDPOINT: 'otel-collector:4318' }),
      ).toContain('"OTEL_EXPORTER_OTLP_ENDPOINT"');
    });
  });

  describe('metrics', () => {
    it('are on by default on port 9464', () => {
      const { error, value } = validate({ ...baseEnv, NODE_ENV: 'development' });
      expect(error).toBeUndefined();
      expect(value).toMatchObject({ METRICS_ENABLED: 'true', METRICS_PORT: 9464 });
    });

    it.each(['yes', 'FALSE', '0'])('rejects METRICS_ENABLED=%s, which telemetry.ts would read as on', (flag) => {
      expect(messageOf({ ...baseEnv, NODE_ENV: 'development', METRICS_ENABLED: flag })).toContain('"METRICS_ENABLED"');
    });

    it('rejects a METRICS_PORT that is not a port', () => {
      expect(messageOf({ ...baseEnv, NODE_ENV: 'development', METRICS_PORT: '70000' })).toContain('"METRICS_PORT"');
    });
  });

  describe('Sentry', () => {
    it('is optional in every environment and defaults the traces sample rate to 0', () => {
      const { error, value } = validate(productionEnv);
      expect(error).toBeUndefined();
      expect(value.SENTRY_TRACES_SAMPLE_RATE).toBe(0);
    });

    it('accepts a DSN, environment, release and sample rate', () => {
      const env = {
        ...baseEnv,
        NODE_ENV: 'development',
        SENTRY_DSN: 'https://public@o0.ingest.sentry.io/1',
        SENTRY_ENVIRONMENT: 'staging',
        SENTRY_RELEASE: 'emma-commerce@1.2.3',
        SENTRY_TRACES_SAMPLE_RATE: '0.1',
      };
      expect(validate(env).error).toBeUndefined();
    });

    it('rejects a DSN that is not an http(s) URI', () => {
      expect(messageOf({ ...baseEnv, NODE_ENV: 'development', SENTRY_DSN: 'not a dsn' })).toContain('"SENTRY_DSN"');
    });

    it.each(['-0.1', '1.5', 'often'])('rejects SENTRY_TRACES_SAMPLE_RATE=%s', (rate) => {
      expect(messageOf({ ...baseEnv, NODE_ENV: 'development', SENTRY_TRACES_SAMPLE_RATE: rate })).toContain(
        '"SENTRY_TRACES_SAMPLE_RATE"',
      );
    });
  });
});
