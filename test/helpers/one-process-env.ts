// Imported first by a spec that starts the ROLE=all process the way the cPanel entry (deploy/cpanel/app.js) does: the
// role and no metrics listener, set before any app module loads (the platform module validates the env when it is
// imported). PORT 0 lets the system pick a free port. Each spec file has its own process.env.
process.env.ROLE = 'all';
process.env.METRICS_ENABLED = 'false';
process.env.PORT = '0';
