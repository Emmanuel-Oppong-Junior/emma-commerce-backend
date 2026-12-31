/**
 * The store's settings on cPanel (P12-C.4): the .env the app writes at its first start, which values it makes itself
 * and which only the store owner can supply. Pure: src/cpanel/first-start.ts reads and writes the file.
 */

/** Secrets the app makes once, while the database holds no release yet, and never changes afterwards. */
export const GENERATED_SECRET_KEYS = [
  'JWT_SECRET',
  'JWT_REFRESH_SECRET',
  'JWT_RESET_SECRET',
  'MFA_ENCRYPTION_KEY',
  'PAYMENT_CONFIG_ENCRYPTION_KEY',
] as const;

/** Values only the store owner can supply; setup names the missing ones (never their values). */
export const OWNER_SUPPLIED_KEYS = [
  'DATABASE_URL',
  'FRONTEND_URL',
  'ALLOWED_ORIGINS',
  'RESEND_API_KEY',
  'RESEND_FROM_EMAIL',
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'FACEBOOK_APP_ID',
  'FACEBOOK_APP_SECRET',
] as const;

/** The first Owner's account, needed while the store has no Owner (bootstrapOwner). */
export const OWNER_ACCOUNT_KEYS = ['OWNER_EMAIL', 'OWNER_NAME', 'OWNER_PASSWORD'] as const;

type Env = Record<string, string | undefined>;

/** The keys among `keys` that are unset or empty. */
export function missingKeys(env: Env, keys: readonly string[]): string[] {
  return keys.filter((key) => !env[key]?.trim());
}

export type SecretsDecision =
  | { make: string[] }
  /** Secrets missing while the database already holds data made with them: never replaced. */
  | { refuse: string[] };

/**
 * Which generated secrets to make: the missing ones, and only while the database holds no release, since data is
 * encrypted and sessions signed with them. Missing ones next to an existing release mean the file was lost.
 */
export function secretsDecision(env: Env, databaseHoldsRelease: boolean): SecretsDecision {
  const missing = missingKeys(env, GENERATED_SECRET_KEYS);
  if (missing.length === 0 || !databaseHoldsRelease) return { make: missing };
  return { refuse: missing };
}

/**
 * The .env text with these values: an empty `KEY=` line takes its value in place, a key not in the file goes at the
 * end. A key that already has a value is never touched.
 */
export function withValues(text: string, values: Record<string, string>): string {
  const pending = new Map(Object.entries(values));
  const lines = text.split('\n').map((line) => {
    const key = /^([A-Z][A-Z0-9_]*)=\s*$/.exec(line)?.[1];
    if (key === undefined || !pending.has(key)) return line;
    const value = pending.get(key);
    pending.delete(key);
    return `${key}=${value}`;
  });
  const present = new Set(lines.map((line) => /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1]).filter(Boolean));
  const appended = [...pending].filter(([key]) => !present.has(key)).map(([key, value]) => `${key}=${value}`);
  const body = lines.join('\n').replace(/\n*$/, '\n');
  return appended.length === 0 ? body : `${body}${appended.join('\n')}\n`;
}

/** .env as the app writes it at its first start when the application root has none. */
export function cpanelEnvTemplate(): string {
  return `# Settings of an Emma Commerce store on cPanel: .env in the Node.js application root (mode 600). The app wrote this
# file at its first start. Fill in the empty values (File Manager: Edit), then restart the application in Setup
# Node.js App. Variables set in Setup Node.js App's environment win over this file. A value holding # goes in double
# quotes (OWNER_PASSWORD="..."): unquoted, # starts a comment.
# The app adds the five secrets further down itself, once the database is reachable and still empty, and never changes
# them: keep a copy of this file off the host, apart from the backups. A restored database is unusable without the
# same MFA_ENCRYPTION_KEY and PAYMENT_CONFIG_ENCRYPTION_KEY. Runbook: docs/runbooks/deploy-cpanel.md.

# Production (Setup Node.js App: Application mode Production sets it too). The release's app.js runs one process
# (ROLE=all), no metrics listener and the database for jobs and short-lived state (STATE_BACKEND=database) itself.
NODE_ENV=production
# Threads for bcrypt and file work: Node's default of 4 keeps each process within the host's process limit.
UV_THREADPOOL_SIZE=4
# Passenger hands each request to the app as if from 127.0.0.1 and adds the client's address, as the web server saw it,
# as the last X-Forwarded-For entry: trusting the loopback hop makes that the client's address, which every per-IP
# limit keys on. If the Owner's sign-in in the audit log shows the host's or Cloudflare's address instead of yours, see
# the runbook (behind Cloudflare usually 2).
TRUST_PROXY=loopback
# Token issuer and audience: any names, kept the same from release to release.
JWT_TOKEN_ISSUER=emma-commerce-api
JWT_TOKEN_AUDIENCE=emma-commerce

# The database and its user from cPanel's MySQL Databases (the user with ALL PRIVILEGES on the database):
#   mysql://USER:PASSWORD@localhost:3306/DATABASE?connectionLimit=5
# Percent-encode special characters of the password (@ %40, : %3A, / %2F, # %23, ? %3F, % %25). On MySQL 8 add
# &allowPublicKeyRetrieval=true. connectionLimit is per process and Passenger may run several: keep processes x
# connectionLimit + 2 within the user's connection limit (setup refuses a pool the limit cannot hold).
DATABASE_URL=

# The first Owner, created at the first start while the store has none (the email counts as verified). Remove
# OWNER_PASSWORD once you have signed in: the app's log reminds you while it is set.
OWNER_EMAIL=
OWNER_NAME=
OWNER_PASSWORD=

# The storefront's https address (links in emails and SMS), at most 100 characters.
FRONTEND_URL=
# Browser origins allowed to call the API, comma-separated: the storefront's address.
ALLOWED_ORIGINS=

# Email through Resend: an API key and the sender address of a domain verified there.
RESEND_API_KEY=
RESEND_FROM_EMAIL=

# Image storage (Cloudinary): all three.
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=

# Google and Facebook sign-in. The app requires all four; without that sign-in, any values that are not placeholders.
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
FACEBOOK_APP_ID=
FACEBOOK_APP_SECRET=

# Optional: remove the # to use one. An empty value is refused.
# SMS through Hubtel, all three or none (cash on delivery, guest checkout and delivery codes need SMS):
# HUBTEL_CLIENT_ID=
# HUBTEL_CLIENT_SECRET=
# HUBTEL_SENDER_ID=
# Error tracking (Sentry DSN):
# SENTRY_DSN=
# Paystack's secret key while the store has none set in the admin (setPaystackConfig):
# PAYSTACK_SECRET_KEY=
# error, warn, info (default) or debug:
# LOG_LEVEL=info

# Made by the app at its first start (64 hexadecimal characters each). Never change them once the store runs.
JWT_SECRET=
JWT_REFRESH_SECRET=
JWT_RESET_SECRET=
MFA_ENCRYPTION_KEY=
PAYMENT_CONFIG_ENCRYPTION_KEY=
`;
}
