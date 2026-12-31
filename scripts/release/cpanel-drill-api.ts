import { base32Decode, totp } from '../../src/iam/mfa/totp';

// The cPanel release drill's calls to the API (scripts/release/cpanel-drill.sh), made from this machine through the
// drill host's Apache and Passenger, as a browser's would be. The Owner's email and password come from DRILL_OWNER_EMAIL
// and DRILL_OWNER_PASSWORD, so they never sit in a process list.
//   health <base URL>             /health/live, /health/ready and a public GraphQL query
//   sign-in <base URL> [<X-Forwarded-For>]
//   low-stock <base URL>          two-factor enrolment, then a product whose opening stock is at its low-stock threshold
//   forgot-password <base URL>    a password reset email for the Owner (an email job)

interface GraphqlAnswer<T> {
  data?: T;
  errors?: { message: string; extensions?: { code?: string; reason?: string } }[];
}

async function graphql<T>(
  base: string,
  query: string,
  variables: Record<string, unknown> = {},
  headers: Record<string, string> = {},
): Promise<T> {
  const response = await fetch(`${base}/graphql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ query, variables }),
  });
  const answer = (await response.json()) as GraphqlAnswer<T>;
  if (answer.errors?.length || !answer.data) {
    const [first] = answer.errors ?? [];
    throw new Error(
      `GraphQL answered HTTP ${response.status}: ${first?.message ?? 'no data'} (${first?.extensions?.code ?? ''} ` +
        `${first?.extensions?.reason ?? ''})`,
    );
  }
  return answer.data;
}

async function getJson(url: string): Promise<{ status: number; body: { status?: string } }> {
  const response = await fetch(url);
  return { status: response.status, body: (await response.json()) as { status?: string } };
}

function owner(): { email: string; password: string } {
  const email = process.env.DRILL_OWNER_EMAIL;
  const password = process.env.DRILL_OWNER_PASSWORD;
  if (!email || !password) throw new Error('Set DRILL_OWNER_EMAIL and DRILL_OWNER_PASSWORD');
  return { email, password };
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
  const code = totp(base32Decode(startMfaEnrollment.secret), Date.now());
  await graphql(
    base,
    'mutation ($code: String!) { confirmMfaEnrollment(code: $code) { recoveryCodes } }',
    { code },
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

async function main(): Promise<void> {
  const [command, base, extra] = process.argv.slice(2);
  if (!base) throw new Error('Usage: cpanel-drill-api.ts <health|sign-in|low-stock|forgot-password> <base URL> ...');
  if (command === 'health') return health(base);
  if (command === 'sign-in') {
    await signIn(base, extra);
    return console.log(`signed in${extra ? ` with X-Forwarded-For: ${extra}` : ''}`);
  }
  if (command === 'low-stock') return lowStock(base);
  if (command === 'forgot-password') return forgotPassword(base);
  throw new Error(`Unknown command "${command}"`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
