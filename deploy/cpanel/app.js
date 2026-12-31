'use strict';

// Passenger's startup file on cPanel (ADR-0019 rule 2): the cPanel bundle has it at its root, next to dist/. Passenger
// loads it with require(), hands its socket to the first server that listens and refuses a second one, so the API and
// the background work run in this one process (ROLE=all) and no metrics listener starts. Both are set here, over any
// value in the application's environment, since no other value works under Passenger.
process.env.ROLE = 'all';
process.env.METRICS_ENABLED = 'false';

// The store's settings live in .env in the application root, Passenger's working directory. Loaded here because error
// tracking and the thread pool size are read before Nest loads .env itself; variables already in the environment (Setup
// Node.js App) win.
if (require('node:fs').existsSync('.env')) process.loadEnvFile('.env');

require('./dist/main.js');
