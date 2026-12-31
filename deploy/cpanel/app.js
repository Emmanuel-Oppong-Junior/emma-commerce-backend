'use strict';

// A release's start on cPanel (ADR-0019 rule 2, P12-C.4): the zip's app.js in the application root, Passenger's startup
// file, requires this one in releases/<bundle>/. Passenger hands its socket to the first server that listens and
// refuses a second, so the API and the background work run in this one process (ROLE=all) with no metrics listener;
// cPanel has no Redis (STATE_BACKEND=database). All three are set here, over any value in the environment, since no
// other value works under Passenger.
process.env.ROLE = 'all';
process.env.METRICS_ENABLED = 'false';
process.env.STATE_BACKEND = 'database';

// The store's settings live in .env in the application root, Passenger's working directory. Loaded here because error
// tracking and the thread pool size are read before Nest loads .env itself; variables already in the environment (Setup
// Node.js App) win.
if (require('node:fs').existsSync('.env')) process.loadEnvFile('.env');

const NODE_MAJOR = 24;
if (Number(process.versions.node.split('.')[0]) < NODE_MAJOR) {
  // The release cannot load on this Node: say so on every request instead of failing to start.
  const message =
    `Setup failed at runtime: Node ${process.versions.node} runs this application, the release needs Node ` +
    `${NODE_MAJOR}. Choose Node ${NODE_MAJOR} in Setup Node.js App, then restart the application`;
  console.error(message);
  require('node:http')
    .createServer((req, res) => {
      const path = (req.url || '/').split('?')[0].replace(/\/+$/, '');
      const live = path === '/health/live';
      const details = { reason: 'SETUP_FAILED', step: 'runtime' };
      const body = live
        ? { status: 'ok', setup: 'failed' }
        : path === '/graphql'
          ? { errors: [{ message, extensions: { code: 'SERVICE_UNAVAILABLE', ...details } }] }
          : { statusCode: 503, path: req.url, message, ...details };
      res.writeHead(live ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    })
    .listen(process.env.PORT || 3000);
  return;
}

require('./dist/cpanel/first-start.js');
