// Stands in for Paystack, Hubtel SMS and Cloudinary (HTTPS on :443, reached as api.paystack.co, smsc.hubtel.com and
// api.cloudinary.com through the container network, told apart by the Host header) and Resend (plain HTTP via the SDK's
// RESEND_BASE_URL), so a load test, the cPanel drill (scripts/release/cpanel-drill.sh) or a UAT environment never calls
// a real provider. State is in memory; restart clears it.
import { createServer as createHttpsServer } from 'node:https';
import { createServer as createHttpServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const LATENCY_MS = Number(process.env.STUB_PAYSTACK_LATENCY_MS ?? 300);
const CERT_DIR = process.env.STUB_CERT_DIR ?? '/certs';
// UAT reads codes and links from the messages; the load test keeps only recipients and subjects.
const KEEP_CONTENT = process.env.STUB_KEEP_CONTENT === '1';

const transactions = new Map();
const refunds = new Map();
// Outcome per reference set through POST /paystack/outcome (default success), for failed and abandoned payments.
const outcomes = new Map();
const stats = { initialized: 0, verified: 0, verifyUnknown: 0, refunds: 0, emails: 0, sms: 0, uploads: 0 };
const LOG_SIZE = 500;
const emails = [];
const texts = [];
let emailDelayMs = 0;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const remember = (log, entry) => {
  log.push(entry);
  if (log.length > LOG_SIZE) log.shift();
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const readJson = async (req) => JSON.parse((await readBody(req)).toString('utf8'));

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function paystack(req, res) {
  const url = new URL(req.url, 'https://api.paystack.co');
  await delay(LATENCY_MS);

  if (req.method === 'POST' && url.pathname === '/transaction/initialize') {
    const body = await readJson(req);
    transactions.set(body.reference, { amount: body.amount, currency: body.currency, channel: body.channels?.[0] });
    stats.initialized++;
    return send(res, 200, {
      status: true,
      message: 'Authorization URL created',
      data: {
        authorization_url: `https://checkout.paystack.test/${encodeURIComponent(body.reference)}`,
        access_code: randomUUID(),
        reference: body.reference,
      },
    });
  }

  const verify = url.pathname.match(/^\/transaction\/verify\/(.+)$/);
  if (req.method === 'GET' && verify) {
    const reference = decodeURIComponent(verify[1]);
    const transaction = transactions.get(reference);
    if (!transaction) {
      stats.verifyUnknown++;
      return send(res, 400, { status: false, message: 'Transaction reference not found' });
    }
    stats.verified++;
    const status = outcomes.get(reference) ?? 'success';
    return send(res, 200, {
      status: true,
      message: 'Verification successful',
      data: {
        reference,
        status,
        amount: transaction.amount,
        currency: transaction.currency,
        channel: transaction.channel === 'mobile_money' ? 'mobile_money' : 'card',
        paid_at: status === 'success' ? new Date().toISOString() : null,
        gateway_response: status === 'success' ? 'Successful' : 'Declined',
        authorization: { signature: `SIG_${reference.slice(0, 12)}` },
      },
    });
  }

  if (req.method === 'GET' && url.pathname === '/transaction') {
    return send(res, 200, { status: true, data: [], meta: { pageCount: 0 } });
  }

  if (req.method === 'POST' && url.pathname === '/refund') {
    const body = await readJson(req);
    stats.refunds++;
    const id = Math.floor(Math.random() * 1e9);
    refunds.set(String(id), { transaction: body.transaction, amount: body.amount });
    return send(res, 200, { status: true, data: { id, status: 'pending', amount: body.amount, currency: 'GHS' } });
  }

  const refund = url.pathname.match(/^\/refund\/(.+)$/);
  if (req.method === 'GET' && refund) {
    const found = refunds.get(decodeURIComponent(refund[1]));
    if (!found) return send(res, 404, { status: false, message: 'Refund not found' });
    return send(res, 200, {
      status: true,
      data: { id: Number(refund[1]), status: 'processed', amount: found.amount, currency: 'GHS' },
    });
  }

  return send(res, 404, { status: false, message: `Stub has no route ${req.method} ${url.pathname}` });
}

async function hubtel(req, res) {
  if (req.method === 'POST' && req.url === '/v1/messages/send') {
    const body = await readJson(req);
    stats.sms++;
    const messageId = randomUUID();
    remember(texts, {
      to: body.To,
      from: body.From,
      ...(KEEP_CONTENT ? { content: body.Content } : {}),
      messageId,
      receivedAt: new Date().toISOString(),
    });
    return send(res, 200, { messageId, status: 0, rate: 0.03, networkId: '62001', clientReference: null });
  }
  return send(res, 404, { message: `Stub has no route ${req.method} ${req.url}` });
}

async function cloudinary(req, res) {
  const upload = req.url.match(/^\/v1_1\/([^/]+)\/image\/upload/);
  if (req.method === 'POST' && upload) {
    const body = await readBody(req);
    const folder = /name="folder"\r\n\r\n([^\r]*)/.exec(body.toString('latin1'))?.[1] ?? '';
    stats.uploads++;
    const publicId = `${folder ? `${folder}/` : ''}${randomUUID()}`;
    const secureUrl = `https://res.cloudinary.test/${upload[1]}/image/upload/${publicId}.png`;
    return send(res, 200, {
      asset_id: randomUUID(),
      public_id: publicId,
      version: 1,
      format: 'png',
      resource_type: 'image',
      type: 'upload',
      bytes: body.length,
      width: 800,
      height: 800,
      created_at: new Date().toISOString(),
      url: secureUrl.replace('https:', 'http:'),
      secure_url: secureUrl,
    });
  }
  if (req.method === 'POST' && /^\/v1_1\/[^/]+\/image\/destroy/.test(req.url)) {
    await readBody(req);
    return send(res, 200, { result: 'ok' });
  }
  return send(res, 404, { error: { message: `Stub has no route ${req.method} ${req.url}` } });
}

function secure(req, res) {
  const host = (req.headers.host ?? '').split(':')[0];
  if (host === 'smsc.hubtel.com') return hubtel(req, res);
  if (host === 'api.cloudinary.com') return cloudinary(req, res);
  return paystack(req, res);
}

async function plain(req, res) {
  const url = new URL(req.url, 'http://stubs');
  if (req.method === 'POST' && url.pathname === '/emails') {
    const email = await readJson(req);
    stats.emails++;
    const entry = { to: email.to, subject: email.subject, receivedAt: Date.now(), respondedAt: null };
    if (KEEP_CONTENT) Object.assign(entry, { text: email.text, html: email.html });
    remember(emails, entry);
    await delay(emailDelayMs);
    entry.respondedAt = Date.now();
    return send(res, 200, { id: randomUUID() });
  }
  if (req.method === 'GET' && url.pathname === '/emails') return send(res, 200, emails);
  if (req.method === 'GET' && url.pathname === '/sms') return send(res, 200, texts);
  if (req.method === 'POST' && url.pathname === '/control') {
    emailDelayMs = Number((await readJson(req)).emailDelayMs) || 0;
    return send(res, 200, { emailDelayMs });
  }
  if (req.method === 'POST' && url.pathname === '/paystack/outcome') {
    const { reference, status } = await readJson(req);
    if (!['success', 'failed', 'abandoned'].includes(status)) return send(res, 400, { message: 'status?' });
    outcomes.set(reference, status);
    return send(res, 200, { reference, status });
  }
  if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true });
  if (req.method === 'GET' && url.pathname === '/stats') return send(res, 200, stats);
  return send(res, 404, { message: `Stub has no route ${req.method} ${req.url}` });
}

const handle = (handler) => (req, res) =>
  Promise.resolve()
    .then(() => handler(req, res))
    .catch((error) => {
      console.error(`stub error on ${req.method} ${req.url}: ${error.message}`);
      send(res, 500, { status: false, message: 'Stub failed' });
    });

createHttpsServer(
  { key: readFileSync(`${CERT_DIR}/server.key`), cert: readFileSync(`${CERT_DIR}/server.crt`) },
  handle(secure),
).listen(443, () => console.log(`Paystack, Hubtel and Cloudinary stubs on :443 (Paystack latency ${LATENCY_MS} ms)`));

createHttpServer(handle(plain)).listen(8080, () => console.log('Resend stub, message logs and /stats on :8080'));
