import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { base32Decode, totp } from '../../src/iam/mfa/totp';

// The cPanel release drill's calls to the API (scripts/release/cpanel-drill.sh), made from this machine through the
// drill host's Apache and Passenger, as a browser's would be. Secrets come from the environment, never the command line:
// DRILL_OWNER_EMAIL and DRILL_OWNER_PASSWORD, DRILL_TOTP_FILE (where low-stock keeps the Owner's two-factor secret) and
// DRILL_PAYSTACK_SECRET (the key order gives the store, which signs the webhook).
//   health <base URL>             /health/live, /health/ready and a public GraphQL query
//   sign-in <base URL> [<X-Forwarded-For>]
//   low-stock <base URL>          two-factor enrolment, then a product whose opening stock is at its low-stock threshold
//   forgot-password <base URL>    a password reset email for the Owner (an email job)
//   order <base URL>              the Owner sets the store up (Paystack key, a delivery zone and its fee, a product in
//                                 stock), a new customer orders it for delivery and pays online; Paystack's webhook,
//                                 signed with the key, confirms the order. Prints orderId=, customer= and step times.

interface GraphqlError {
  message: string;
  extensions?: { code?: string; reason?: string; mfaChallenge?: string };
}

interface GraphqlAnswer<T> {
  data?: T;
  errors?: GraphqlError[];
}

const CUSTOMER_PASSWORD_LENGTH = 12;
const TOTP_STEP_MS = 30_000;

async function graphqlAnswer<T>(
  base: string,
  query: string,
  variables: Record<string, unknown>,
  headers: Record<string, string>,
): Promise<{ status: number; answer: GraphqlAnswer<T> }> {
  const response = await fetch(`${base}/graphql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ query, variables }),
  });
  return { status: response.status, answer: (await response.json()) as GraphqlAnswer<T> };
}

async function graphql<T>(
  base: string,
  query: string,
  variables: Record<string, unknown> = {},
  headers: Record<string, string> = {},
): Promise<T> {
  const { status, answer } = await graphqlAnswer<T>(base, query, variables, headers);
  if (answer.errors?.length || !answer.data) {
    const [first] = answer.errors ?? [];
    throw new Error(
      `GraphQL answered HTTP ${status}: ${first?.message ?? 'no data'} (${first?.extensions?.code ?? ''} ` +
        `${first?.extensions?.reason ?? ''})`,
    );
  }
  return answer.data;
}

async function getJson(url: string): Promise<{ status: number; body: { status?: string } }> {
  const response = await fetch(url);
  return { status: response.status, body: (await response.json()) as { status?: string } };
}

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}`);
  return value;
}

function owner(): { email: string; password: string } {
  return { email: env('DRILL_OWNER_EMAIL'), password: env('DRILL_OWNER_PASSWORD') };
}

/** A code for a time step the account has not used yet: the API refuses a step used before. */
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

async function signIn(base: string, forwardedFor?: string): Promise<string> {
  const { signIn: tokens } = await graphql<{ signIn: { accessToken: string } }>(
    base,
    'mutation ($input: SignInInput!) { signIn(input: $input) { accessToken } }',
    { input: owner() },
    forwardedFor ? { 'X-Forwarded-For': forwardedFor } : {},
  );
  return tokens.accessToken;
}

/** The Owner's sign-in once two-factor is on: signIn answers MFA_REQUIRED with a challenge to complete. */
async function signInWithTwoFactor(base: string, secret: string): Promise<string> {
  const { answer } = await graphqlAnswer(
    base,
    'mutation ($input: SignInInput!) { signIn(input: $input) { accessToken } }',
    { input: owner() },
    {},
  );
  const challenge = answer.errors?.[0]?.extensions?.mfaChallenge;
  if (!challenge) throw new Error(`signIn did not ask for the second factor: ${JSON.stringify(answer.errors ?? [])}`);
  const { completeMfaSignIn } = await graphql<{ completeMfaSignIn: { accessToken: string } }>(
    base,
    'mutation ($input: CompleteMfaSignInInput!) { completeMfaSignIn(input: $input) { accessToken } }',
    { input: { challenge, code: await freshCode(secret) } },
  );
  return completeMfaSignIn.accessToken;
}

async function health(base: string): Promise<void> {
  const live = await getJson(`${base}/health/live`);
  const ready = await getJson(`${base}/health/ready`);
  if (live.status !== 200 || ready.status !== 200 || ready.body.status !== 'ok') {
    throw new Error(`health: live ${live.status}, ready ${ready.status} ${JSON.stringify(ready.body)}`);
  }
  const { storeFeatures } = await graphql<{ storeFeatures: { key: string }[] }>(base, '{ storeFeatures { key } }');
  console.log(`live 200, ready ok, storeFeatures answered ${storeFeatures.length} features`);
}

async function lowStock(base: string): Promise<void> {
  const bearer = { Authorization: `Bearer ${await signIn(base)}` };
  const { startMfaEnrollment } = await graphql<{ startMfaEnrollment: { secret: string } }>(
    base,
    'mutation { startMfaEnrollment { secret } }',
    {},
    bearer,
  );
  writeFileSync(env('DRILL_TOTP_FILE'), startMfaEnrollment.secret, { mode: 0o600 });
  await graphql(
    base,
    'mutation ($code: String!) { confirmMfaEnrollment(code: $code) { recoveryCodes } }',
    { code: await freshCode(startMfaEnrollment.secret) },
    bearer,
  );
  // The default threshold is 5: an opening stock of 3 records inventory.low_stock.v1 with the product.
  const { createProduct } = await graphql<{ createProduct: { id: string } }>(
    base,
    'mutation ($input: CreateProductInput!) { createProduct(createProductInput: $input) { id } }',
    { input: { name: 'Drill desk lamp', variants: [{ basePrice: '25.00', quantity: 3 }] } },
    bearer,
  );
  console.log(`productId=${createProduct.id}`);
}

async function forgotPassword(base: string): Promise<void> {
  await graphql(base, 'mutation ($input: ForgotPasswordInput!) { forgotPassword(input: $input) }', {
    input: { email: owner().email },
  });
  console.log('forgotPassword answered');
}

async function timed<T>(label: string, work: () => Promise<T>): Promise<T> {
  const started = Date.now();
  const result = await work();
  console.log(`step ${((Date.now() - started) / 1000).toFixed(1)} s: ${label}`);
  return result;
}

async function order(base: string): Promise<void> {
  const secret = readFileSync(env('DRILL_TOTP_FILE'), 'utf8').trim();
  const paystackKey = env('DRILL_PAYSTACK_SECRET');
  const staff = {
    Authorization: `Bearer ${await timed('Owner sign-in with two-factor', () => signInWithTwoFactor(base, secret))}`,
  };
  await timed('step-up', async () =>
    graphql(
      base,
      'mutation ($code: String!) { stepUp(code: $code) { validUntil } }',
      {
        code: await freshCode(secret),
      },
      staff,
    ),
  );
  await timed('Paystack key, checked against the stand-in', () =>
    graphql(
      base,
      'mutation ($input: SetPaystackConfigInput!) { setPaystackConfig(input: $input) { paystack { source } } }',
      { input: { secretKey: paystackKey } },
      staff,
    ),
  );
  await timed('delivery zone Greater Accra, standard fee 15.00', async () => {
    const { createShippingZone } = await graphql<{ createShippingZone: { id: string } }>(
      base,
      'mutation ($input: CreateShippingZoneInput!) { createShippingZone(input: $input) { id } }',
      { input: { name: 'Drill Greater Accra', areas: [{ region: 'GREATER_ACCRA' }] } },
      staff,
    );
    await graphql(
      base,
      'mutation ($zoneId: ID!, $input: CreateRateRuleInput!) { createRateRule(zoneId: $zoneId, input: $input) { id } }',
      { zoneId: createShippingZone.id, input: { serviceLevel: 'STANDARD', baseFee: '15.00' } },
      staff,
    );
  });
  const variantId = await timed('a published product, 10 in stock', async () => {
    const { createProduct } = await graphql<{ createProduct: { variants: { id: string }[] } }>(
      base,
      'mutation ($input: CreateProductInput!) { createProduct(createProductInput: $input) { variants { id } } }',
      { input: { name: 'Drill kettle', status: 'PUBLISHED', variants: [{ basePrice: '120.00', quantity: 10 }] } },
      staff,
    );
    return createProduct.variants[0].id;
  });

  const email = `customer-${randomBytes(4).toString('hex')}@drill.example.com`;
  const password = `Drill-${randomBytes(CUSTOMER_PASSWORD_LENGTH / 2).toString('hex')}-Aa1`;
  const customer = await timed('a customer signs up', async () => {
    const { signUp } = await graphql<{ signUp: { accessToken: string } }>(
      base,
      'mutation ($input: SignUpInput!) { signUp(input: $input) { accessToken } }',
      { input: { email, name: 'Drill Customer', password } },
    );
    return { Authorization: `Bearer ${signUp.accessToken}` };
  });
  const placed = await timed('address, cart, checkout quote, order', async () => {
    const { createAddress } = await graphql<{ createAddress: { id: string } }>(
      base,
      'mutation ($input: CreateAddressInput!) { createAddress(input: $input) { id } }',
      {
        input: {
          recipientName: 'Drill Customer',
          phone: '0241234567',
          region: 'GREATER_ACCRA',
          city: 'Accra',
          street: '1 Drill Street',
        },
      },
      customer,
    );
    await graphql(
      base,
      'mutation ($input: AddToCartInput!) { addToCart(input: $input) { id } }',
      { input: { variantId, quantity: 2 } },
      customer,
    );
    const choice = { fulfillmentType: 'DELIVERY', shippingAddressId: createAddress.id, paymentMethod: 'ONLINE' };
    const { checkoutQuote } = await graphql<{ checkoutQuote: { quoteHash: string } }>(
      base,
      'query ($input: CheckoutQuoteInput!) { checkoutQuote(input: $input) { quoteHash } }',
      { input: choice },
      customer,
    );
    const { createOrder } = await graphql<{
      createOrder: { id: string; orderNumber: string; grandTotal: { amount: string } };
    }>(
      base,
      'mutation ($input: CreateOrderInput!) { createOrder(input: $input) { id orderNumber grandTotal { amount } } }',
      {
        input: {
          ...choice,
          quoteHash: checkoutQuote.quoteHash,
          contactEmail: email,
          contactPhone: '0241234567',
          idempotencyKey: `drill-${randomBytes(6).toString('hex')}`,
        },
      },
      customer,
    );
    return createOrder;
  });
  const reference = await timed('POST /payment/initialize (Paystack stand-in)', async () => {
    const response = await fetch(`${base}/payment/initialize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...customer },
      body: JSON.stringify({ orderId: placed.id, paymentMethod: 'CARD', idempotencyKey: `pay-${placed.id}` }),
    });
    const attempt = (await response.json()) as { reference?: string; authorizationUrl?: string };
    if (!response.ok || !attempt.reference) {
      throw new Error(`payment/initialize answered HTTP ${response.status}: ${JSON.stringify(attempt)}`);
    }
    return attempt.reference;
  });
  await timed("Paystack's signed charge.success webhook, until the order is CONFIRMED", async () => {
    const body = JSON.stringify({
      event: 'charge.success',
      data: {
        id: Date.now(),
        reference,
        amount: Number(placed.grandTotal.amount.replace('.', '')),
        currency: 'GHS',
        status: 'success',
      },
    });
    const response = await fetch(`${base}/payment/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-paystack-signature': createHmac('sha512', paystackKey).update(body).digest('hex'),
      },
      body,
    });
    if (response.status !== 200) throw new Error(`the webhook answered HTTP ${response.status}`);
    for (let attempt = 0; attempt < 120; attempt++) {
      const { order: current } = await graphql<{ order: { status: string } }>(
        base,
        'query ($id: String!) { order(orderId: $id) { status } }',
        { id: placed.id },
        customer,
      );
      if (current.status === 'CONFIRMED') return;
      await sleep(1_000);
    }
    throw new Error(`order ${placed.orderNumber} is not CONFIRMED two minutes after the webhook`);
  });
  console.log(`orderId=${placed.id} orderNumber=${placed.orderNumber} grandTotal=${placed.grandTotal.amount}`);
  console.log(`customer=${email}`);
}

async function main(): Promise<void> {
  const [command, base, extra] = process.argv.slice(2);
  if (!base) {
    throw new Error('Usage: cpanel-drill-api.ts <health|sign-in|low-stock|forgot-password|order> <base URL> ...');
  }
  if (command === 'health') return health(base);
  if (command === 'sign-in') {
    await signIn(base, extra);
    return console.log(`signed in${extra ? ` with X-Forwarded-For: ${extra}` : ''}`);
  }
  if (command === 'low-stock') return lowStock(base);
  if (command === 'forgot-password') return forgotPassword(base);
  if (command === 'order') return order(base);
  throw new Error(`Unknown command "${command}"`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
