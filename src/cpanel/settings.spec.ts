import { randomBytes } from 'node:crypto';
import { envValidationSchema } from '../config/env.validation';
import { insideWebRoot } from './host-paths';
import {
  cpanelEnvTemplate,
  GENERATED_SECRET_KEYS,
  missingKeys,
  OWNER_ACCOUNT_KEYS,
  OWNER_SUPPLIED_KEYS,
  secretsDecision,
  withValues,
} from './settings';

const hex = () => randomBytes(32).toString('hex');

/** The template's KEY=value lines, and the optional `# KEY=` ones. */
function templateKeys(): { active: Map<string, string>; optional: string[] } {
  const active = new Map<string, string>();
  const optional: string[] = [];
  for (const line of cpanelEnvTemplate().split('\n')) {
    const set = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (set) active.set(set[1], set[2]);
    const commented = /^# ([A-Z][A-Z0-9_]*)=/.exec(line);
    if (commented) optional.push(commented[1]);
  }
  return { active, optional };
}

const validate = (env: Record<string, string>) =>
  envValidationSchema.validate(env, { allowUnknown: true, abortEarly: false }).error?.details ?? [];

const OWNER_VALUES: Record<string, string> = {
  DATABASE_URL: 'mysql://shop_user:secret-pass@localhost:3306/shop_store?connectionLimit=5',
  FRONTEND_URL: 'https://shop.example.com',
  ALLOWED_ORIGINS: 'https://shop.example.com',
  RESEND_API_KEY: `re_${hex().slice(0, 24)}`,
  RESEND_FROM_EMAIL: 'orders@shop.example.com',
  CLOUDINARY_CLOUD_NAME: 'shop-cloud',
  CLOUDINARY_API_KEY: '412345678901234',
  CLOUDINARY_API_SECRET: hex().slice(0, 27),
  GOOGLE_CLIENT_ID: '123-abc.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: hex().slice(0, 24),
  FACEBOOK_APP_ID: '1234567890123',
  FACEBOOK_APP_SECRET: hex().slice(0, 32),
  OWNER_EMAIL: 'owner@shop.example.com',
  OWNER_NAME: 'Shop Owner',
  OWNER_PASSWORD: 'Owner-Pass-123#',
};

describe('cPanel settings (src/cpanel/settings.ts)', () => {
  describe('which secrets the app makes', () => {
    it('makes the missing ones while the database holds no release, never one that has a value', () => {
      expect(secretsDecision({}, false)).toEqual({ make: [...GENERATED_SECRET_KEYS] });
      expect(secretsDecision({ JWT_SECRET: hex(), MFA_ENCRYPTION_KEY: '' }, false)).toEqual({
        make: ['JWT_REFRESH_SECRET', 'JWT_RESET_SECRET', 'MFA_ENCRYPTION_KEY', 'PAYMENT_CONFIG_ENCRYPTION_KEY'],
      });
    });

    it('makes none once the database holds data: missing ones are named for the owner to put back', () => {
      const all = Object.fromEntries(GENERATED_SECRET_KEYS.map((key) => [key, hex()]));
      expect(secretsDecision(all, true)).toEqual({ make: [] });
      expect(secretsDecision({ ...all, PAYMENT_CONFIG_ENCRYPTION_KEY: undefined }, true)).toEqual({
        refuse: ['PAYMENT_CONFIG_ENCRYPTION_KEY'],
      });
    });
  });

  describe('writing values into .env', () => {
    it('fills an empty KEY= line in place and appends a key the file lacks', () => {
      const text = '# keep this\nJWT_SECRET=\nOTHER=1\n';
      expect(withValues(text, { JWT_SECRET: 'aa', MFA_ENCRYPTION_KEY: 'bb' })).toBe(
        '# keep this\nJWT_SECRET=aa\nOTHER=1\nMFA_ENCRYPTION_KEY=bb\n',
      );
    });

    it('never touches a key that has a value, nor a commented example', () => {
      const text = 'JWT_SECRET=kept\n# HUBTEL_CLIENT_ID=\n';
      expect(withValues(text, { JWT_SECRET: 'new' })).toBe(text);
      expect(withValues(text, { HUBTEL_CLIENT_ID: 'x' })).toBe(`${text}HUBTEL_CLIENT_ID=x\n`);
    });
  });

  describe('the .env template', () => {
    const { active, optional } = templateKeys();
    const known = Object.keys(envValidationSchema.describe().keys as object);

    it('names only variables the app, libuv or the first start reads', () => {
      for (const key of [...active.keys(), ...optional]) {
        const readByApp = [...known, 'UV_THREADPOOL_SIZE', ...OWNER_ACCOUNT_KEYS].includes(key);
        expect([key, readByApp]).toEqual([key, true]);
      }
    });

    it('leaves blank exactly what the owner supplies and what the app makes', () => {
      const blanks = [...active].filter(([, value]) => value === '').map(([key]) => key);
      expect(blanks.sort()).toEqual([...OWNER_SUPPLIED_KEYS, ...OWNER_ACCOUNT_KEYS, ...GENERATED_SECRET_KEYS].sort());
      expect(Object.fromEntries([...active].filter(([, value]) => value !== ''))).toEqual({
        NODE_ENV: 'production',
        UV_THREADPOOL_SIZE: '4',
        TRUST_PROXY: 'loopback',
        JWT_TOKEN_ISSUER: 'emma-commerce-api',
        JWT_TOKEN_AUDIENCE: 'emma-commerce',
      });
    });

    it('covers every variable the app requires in production without Redis', () => {
      const required = validate({ NODE_ENV: 'production', STATE_BACKEND: 'database' })
        .filter((detail) => detail.type === 'any.required')
        .map((detail) => String(detail.path[0]));
      expect(required.length).toBeGreaterThan(10);
      for (const key of required) expect([key, active.has(key)]).toEqual([key, true]);
    });

    it('starts the app once filled in and its secrets made, and names each value still missing', () => {
      const env = Object.fromEntries(active);
      expect(missingKeys(env, OWNER_SUPPLIED_KEYS)).toEqual([...OWNER_SUPPLIED_KEYS]);
      const secrets = Object.fromEntries(GENERATED_SECRET_KEYS.map((key) => [key, hex()]));
      const filled = { ...env, ...OWNER_VALUES, ...secrets, STATE_BACKEND: 'database' };
      expect(missingKeys(filled, [...OWNER_SUPPLIED_KEYS, ...OWNER_ACCOUNT_KEYS])).toEqual([]);
      expect(validate(filled)).toEqual([]);
    });
  });

  it('knows the web root by its folder name, through the www link too', () => {
    expect(insideWebRoot('/home/shop/public_html/emma-api')).toBe(true);
    expect(insideWebRoot('/home/shop/www')).toBe(true);
    expect(insideWebRoot('/home/shop/emma-api')).toBe(false);
    expect(insideWebRoot('/home/shop/public_html_backup')).toBe(false);
  });
});
