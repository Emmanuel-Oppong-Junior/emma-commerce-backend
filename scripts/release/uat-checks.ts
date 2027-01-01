import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { base32Decode, totp } from '../../src/iam/mfa/totp';

// Environment checks for a UAT environment kept by `drill.sh --uat` or `cpanel-drill.sh --uat` (P12-U.1), made from
// this machine through the environment's proxy (Caddy, or Apache and Passenger), as a browser's calls would be. Each
// check prints PASS or FAIL with what it saw; the exit code is the number of failures. Sign-in details come from the
// environment's demo-accounts.md, never the command line or the output.
//   npx ts-node --transpile-only scripts/release/uat-checks.ts <base URL> <messages URL> <demo-accounts.md> [--quick]
//   --quick  only what must survive a restart: health, catalogue, sign-ins, a seeded order, background jobs
// The VPS's Caddy serves localhost with its internal CA: run with NODE_TLS_REJECT_UNAUTHORIZED=0 there.

interface GraphqlError {
  message: string;
  extensions?: { code?: string; reason?: string; mfaChallenge?: string };
}
interface GraphqlAnswer<T> {
  data?: T;
  errors?: GraphqlError[];
}
interface Accounts {
  password: string;
  totpSecret: string;
  staff: Record<string, string>;
  customers: { email: string; notes: string }[];
  orders: { number: string; customer: string; state: string }[];
}

const TOTP_STEP_MS = 30_000;
const [base, messages, accountsFile, ...flags] = process.argv.slice(2);
const quick = flags.includes('--quick');
let failures = 0;

function readAccounts(file: string): Accounts {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const indentedAfter = (marker: RegExp) => {
    const start = lines.findIndex((line) => marker.test(line));
    return (lines.slice(start + 1).find((line) => /^ {4}\S+\s*$/.test(line)) ?? '').trim();
  };
  const accounts: Accounts = {
    password: indentedAfter(/same password/i),
    totpSecret: indentedAfter(/TOTP code/i),
    staff: {},
    customers: [],
    orders: [],
  };
  let section = '';
  for (const line of lines) {
    if (line.startsWith('## ')) section = line.slice(3).trim();
    const cells = line.split('|').map((cell) => cell.trim());
    if (cells.length < 4 || cells[1].startsWith('---') || cells[1] === 'Role' || cells[1] === 'Customer') continue;
    if (section === 'Staff') accounts.staff[cells[1]] ??= cells[2];
    if (section === 'Customers') accounts.customers.push({ email: cells[2], notes: cells[4] ?? '' });
    if (section === 'Orders to start from' && cells[1] !== 'Order') {
      accounts.orders.push({ number: cells[1], customer: cells[2], state: cells[3] });
    }
  }
  return accounts;
}

async function graphqlAnswer<T>(
  query: string,
  variables: Record<string, unknown> = {},
  headers: Record<string, string> = {},
): Promise<{ status: number; answer: GraphqlAnswer<T>; headers: Headers }> {
  const response = await fetch(`${base}/graphql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ query, variables }),
  });
  return { status: response.status, answer: (await response.json()) as GraphqlAnswer<T>, headers: response.headers };
}

async function graphql<T>(
  query: string,
  variables: Record<string, unknown> = {},
  headers: Record<string, string> = {},
): Promise<T> {
  const { status, answer } = await graphqlAnswer<T>(query, variables, headers);
  if (answer.errors?.length || !answer.data) {
    const [first] = answer.errors ?? [];
    throw new Error(
      `HTTP ${status}: ${first?.message ?? 'no data'} (${first?.extensions?.code ?? ''} ${first?.extensions?.reason ?? ''})`,
    );
  }
  return answer.data;
}

async function check(name: string, run: () => Promise<string>): Promise<void> {
  const started = Date.now();
  try {
    const seen = await run();
    console.log(`PASS ${name} (${((Date.now() - started) / 1000).toFixed(1)} s): ${seen}`);
  } catch (error) {
    failures++;
    console.log(`FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

let lastStep = 0;
async function freshCode(secret: string): Promise<string> {
  for (;;) {
    const step = Math.floor(Date.now() / TOTP_STEP_MS);
    if (step > lastStep) {
      lastStep = step;
      return totp(base32Decode(secret), Date.now());
    }
    await sleep(1_000);
  }
}

const SIGN_IN = 'mutation ($input: SignInInput!) { signIn(input: $input) { accessToken } }';

async function signIn(email: string, password: string): Promise<Record<string, string>> {
  const { signIn: tokens } = await graphql<{ signIn: { accessToken: string } }>(SIGN_IN, {
    input: { email, password },
  });
  return { Authorization: `Bearer ${tokens.accessToken}` };
}

async function signInWithTwoFactor(email: string, accounts: Accounts): Promise<Record<string, string>> {
  const { answer } = await graphqlAnswer(SIGN_IN, { input: { email, password: accounts.password } });
  const challenge = answer.errors?.[0]?.extensions?.mfaChallenge;
  expect(challenge, `signIn did not ask for the second factor: ${JSON.stringify(answer.errors ?? [])}`);
  const { completeMfaSignIn } = await graphql<{ completeMfaSignIn: { accessToken: string } }>(
    'mutation ($input: CompleteMfaSignInInput!) { completeMfaSignIn(input: $input) { accessToken } }',
    { input: { challenge, code: await freshCode(accounts.totpSecret) } },
  );
  return { Authorization: `Bearer ${completeMfaSignIn.accessToken}` };
}

async function messageLog<T>(kind: 'emails' | 'sms'): Promise<T[]> {
  const response = await fetch(`${messages}/${kind}`);
  expect(response.ok, `the stand-ins' /${kind} answered HTTP ${response.status}`);
  return (await response.json()) as T[];
}

async function waitFor<T>(what: string, seconds: number, probe: () => Promise<T | undefined>): Promise<T> {
  for (let i = 0; i < seconds; i++) {
    const found = await probe();
    if (found !== undefined) return found;
    await sleep(1_000);
  }
  throw new Error(`no ${what} after ${seconds} s`);
}

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function main(): Promise<void> {
  if (!base || !messages || !accountsFile) {
    throw new Error('Usage: uat-checks.ts <base URL> <messages URL> <demo-accounts.md> [--quick]');
  }
  const accounts = readAccounts(accountsFile);
  const ownerEmail = accounts.staff.OWNER;
  expect(ownerEmail && accounts.password && accounts.totpSecret, `${accountsFile} has no Owner, password or secret`);
  const verified = accounts.customers.find((c) => !c.notes.includes('NOT verified') && !c.notes.includes('Rest of'));
  expect(verified, 'no phone-verified customer in Greater Accra or Ashanti');

  await check('health: /health/live and /health/ready', async () => {
    const live = await fetch(`${base}/health/live`);
    const ready = await fetch(`${base}/health/ready`);
    const body = (await ready.json()) as { status?: string; info?: Record<string, unknown> };
    expect(
      live.status === 200 && ready.status === 200 && body.status === 'ok',
      `live ${live.status}, ready ${ready.status}`,
    );
    return `live 200, ready ok (${Object.keys(body.info ?? {}).join(', ')})`;
  });

  await check('catalogue: published products, homepage', async () => {
    const { products, homepage } = await graphql<{ products: { edges: unknown[] }; homepage: unknown[] }>(
      '{ products(paginationArgs: { first: 20 }) { edges { cursor } } homepage { __typename } }',
    );
    expect(products.edges.length > 0, 'no products: the seed is not served');
    return `${products.edges.length} products on the first page, ${homepage.length} homepage blocks`;
  });

  const customer = { Authorization: '' };
  await check('customer sign-in (phone verified)', async () => {
    Object.assign(customer, await signIn(verified.email, accounts.password));
    const { userAddresses } = await graphql<{ userAddresses: { id: string }[] }>(
      '{ userAddresses { id } }',
      {},
      customer,
    );
    return `signed in; ${userAddresses.length} saved addresses`;
  });

  const owner = { Authorization: '' };
  await check('Owner sign-in with two-factor', async () => {
    Object.assign(owner, await signInWithTwoFactor(ownerEmail, accounts));
    return 'MFA_REQUIRED, then completeMfaSignIn';
  });

  await check('seeded orders readable by staff', async () => {
    const { orders } = await graphql<{ orders: { orderNumber: string }[] }>(
      '{ orders(first: 50) { orderNumber } }',
      {},
      owner,
    );
    const seeded = accounts.orders.filter((o) => orders.some((found) => String(found.orderNumber) === o.number));
    expect(orders.length > 0, 'staff see no orders');
    return `${orders.length} orders on the first page, ${seeded.length} of them listed in demo-accounts.md`;
  });

  await check('background jobs: none failed on any queue', async () => {
    const queues = ['NOTIFICATIONS', 'WEBHOOKS', 'MAINTENANCE', 'IMPORTS'];
    const failed: string[] = [];
    for (const queue of queues) {
      const { failedJobs } = await graphql<{ failedJobs: { name: string; failedReason: string }[] }>(
        'query ($queue: JobQueue!) { failedJobs(queue: $queue, first: 20) { name failedReason } }',
        { queue },
        owner,
      );
      failed.push(...failedJobs.map((job) => `${queue}:${job.name} (${job.failedReason.slice(0, 80)})`));
    }
    expect(failed.length === 0, failed.join('; '));
    return `${queues.length} queues, no failed job`;
  });

  if (quick) return;

  await check('security headers on GraphQL', async () => {
    const { headers } = await graphqlAnswer('{ storeFeatures { key } }');
    const wanted = ['content-security-policy', 'x-content-type-options'];
    if (base.startsWith('https:')) wanted.push('strict-transport-security');
    const missing = wanted.filter((name) => !headers.get(name));
    expect(missing.length === 0, `missing ${missing.join(', ')}`);
    return wanted.join(', ');
  });

  await check('introspection off in production', async () => {
    const { answer } = await graphqlAnswer('{ __schema { queryType { name } } }');
    expect(answer.errors?.length && !answer.data?.['__schema' as never], 'introspection answered');
    return `refused: ${answer.errors[0].message.slice(0, 80)}`;
  });

  await check('CORS: an unknown origin is not allowed', async () => {
    const response = await fetch(`${base}/graphql`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example.com', 'Access-Control-Request-Method': 'POST' },
    });
    const allowed = response.headers.get('access-control-allow-origin');
    expect(allowed !== 'https://evil.example.com' && allowed !== '*', `allowed: ${allowed}`);
    return `HTTP ${response.status}, allow-origin ${allowed ?? 'none'}`;
  });

  await check('email: a password reset reaches the Resend stand-in with its link', async () => {
    const target = accounts.customers[accounts.customers.length - 1].email;
    const since = Date.now();
    await graphql('mutation ($input: ForgotPasswordInput!) { forgotPassword(input: $input) }', {
      input: { email: target },
    });
    const email = await waitFor('reset email', 90, async () =>
      (await messageLog<{ to: string | string[]; subject: string; text?: string; receivedAt: number }>('emails')).find(
        (e) => [e.to].flat().includes(target) && e.receivedAt >= since,
      ),
    );
    expect(email.text?.includes('/reset-password#token='), 'the email has no reset link');
    return `"${email.subject}" with a reset-password link`;
  });

  await check('SMS: a phone code reaches the Hubtel stand-in; a wrong code is refused', async () => {
    const unverified = accounts.customers.find((c) => c.notes.includes('NOT verified'));
    expect(unverified, 'no customer with an unverified phone');
    const bearer = await signIn(unverified.email, accounts.password);
    const since = new Date().toISOString();
    const { requestPhoneVerification } = await graphql<{ requestPhoneVerification: { phoneLast3: string } }>(
      'mutation { requestPhoneVerification { phoneLast3 } }',
      {},
      bearer,
    );
    const text = await waitFor('SMS', 90, async () =>
      (await messageLog<{ to: string; content?: string; receivedAt: string }>('sms')).find(
        (t) => t.to.endsWith(requestPhoneVerification.phoneLast3) && t.receivedAt >= since,
      ),
    );
    const code = /\b(\d{6})\b/.exec(text.content ?? '')?.[1];
    expect(code, 'the text holds no 6-digit code');
    const wrong = code === '000000' ? '111111' : '000000';
    const { answer } = await graphqlAnswer(
      'mutation ($input: VerifyPhoneInput!) { verifyPhone(input: $input) { __typename } }',
      { input: { code: wrong } },
      bearer,
    );
    expect(answer.errors?.length, 'a wrong code was accepted');
    return `text to …${requestPhoneVerification.phoneLast3} with a 6-digit code; wrong code ${answer.errors[0].extensions?.reason ?? answer.errors[0].extensions?.code}`;
  });

  await check('image upload through the Cloudinary stand-in', async () => {
    const form = new FormData();
    form.append('file', new Blob([PNG_1X1], { type: 'image/png' }), 'uat.png');
    const response = await fetch(`${base}/upload/single-image`, { method: 'POST', headers: owner, body: form });
    const body = (await response.json()) as Record<string, unknown>;
    const url = JSON.stringify(body).match(/https:\/\/res\.cloudinary\.test\/[^"]+/)?.[0];
    expect(response.ok && url, `HTTP ${response.status}: ${JSON.stringify(body).slice(0, 200)}`);
    return url;
  });

  await check('a pickup order paid online (Paystack stand-in), its emails sent', async () => {
    const { products } = await graphql<{
      products: { edges: { node: { variants: { id: string; available: number }[] } }[] };
    }>(
      '{ products(filterArgs: { inStock: true }, paginationArgs: { first: 20 }) { edges { node { variants { id available } } } } }',
      {},
      customer,
    );
    const variant = products.edges.flatMap((e) => e.node.variants).find((v) => v.available > 0);
    expect(variant, 'no variant in stock');
    const { activePickupLocations: pickupLocations } = await graphql<{ activePickupLocations: { id: string }[] }>(
      '{ activePickupLocations { id } }',
      {},
      customer,
    );
    expect(pickupLocations.length, 'no pickup point');
    await graphql('mutation { clearCart { id } }', {}, customer);
    await graphql(
      'mutation ($input: AddToCartInput!) { addToCart(input: $input) { id } }',
      { input: { variantId: variant.id, quantity: 1 } },
      customer,
    );
    const choice = { fulfillmentType: 'PICKUP', pickupLocationId: pickupLocations[0].id, paymentMethod: 'ONLINE' };
    const { checkoutQuote } = await graphql<{ checkoutQuote: { quoteHash: string } }>(
      'query ($input: CheckoutQuoteInput!) { checkoutQuote(input: $input) { quoteHash } }',
      { input: choice },
      customer,
    );
    const since = Date.now();
    const { createOrder } = await graphql<{ createOrder: { id: string; orderNumber: string } }>(
      'mutation ($input: CreateOrderInput!) { createOrder(input: $input) { id orderNumber } }',
      {
        input: {
          ...choice,
          quoteHash: checkoutQuote.quoteHash,
          contactEmail: verified.email,
          contactPhone: '0241234567',
          idempotencyKey: `uat-${randomBytes(6).toString('hex')}`,
        },
      },
      customer,
    );
    const response = await fetch(`${base}/payment/initialize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...customer },
      body: JSON.stringify({ orderId: createOrder.id, paymentMethod: 'CARD', idempotencyKey: `pay-${createOrder.id}` }),
    });
    const attempt = (await response.json()) as { reference?: string };
    expect(response.ok && attempt.reference, `payment/initialize HTTP ${response.status}: ${JSON.stringify(attempt)}`);
    await graphql(
      'mutation ($input: VerifyPaymentInput!) { verifyPayment(verifyPaymentInput: $input) { id } }',
      { input: { reference: attempt.reference } },
      customer,
    );
    const status = await waitFor('CONFIRMED order', 60, async () => {
      const { order } = await graphql<{ order: { status: string } }>(
        'query ($id: String!) { order(orderId: $id) { status } }',
        { id: createOrder.id },
        customer,
      );
      return order.status === 'CONFIRMED' ? order.status : undefined;
    });
    const subjects = await waitFor('two order emails', 120, async () => {
      const found = (await messageLog<{ to: string | string[]; subject: string; receivedAt: number }>('emails'))
        .filter((e) => [e.to].flat().includes(verified.email) && e.receivedAt >= since)
        .map((e) => e.subject);
      return found.length >= 2 ? found : undefined;
    });
    return `${createOrder.orderNumber} ${status}; emails: ${subjects.join(' | ')}`;
  });

  await check('rate limit: forgotPassword for one email is limited (429 RATE_LIMITED)', async () => {
    const email = `uat-limit-${randomBytes(3).toString('hex')}@example.com`;
    for (let i = 0; i < 12; i++) {
      const { status, answer } = await graphqlAnswer(
        'mutation ($input: ForgotPasswordInput!) { forgotPassword(input: $input) }',
        { input: { email } },
      );
      const reason = answer.errors?.[0]?.extensions?.reason;
      if (reason === 'RATE_LIMITED') return `limited at call ${i + 1} (HTTP ${status})`;
    }
    throw new Error('12 calls were not limited');
  });
}

main()
  .catch((error: unknown) => {
    failures++;
    console.log(`FAIL setup: ${error instanceof Error ? error.message : String(error)}`);
  })
  .finally(() => {
    console.log(failures === 0 ? 'RESULT: PASS' : `RESULT: ${failures} FAILED`);
    process.exitCode = Math.min(failures, 100);
  });
