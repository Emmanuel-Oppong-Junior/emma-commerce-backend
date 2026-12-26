// Imported first by a spec that runs with STATE_BACKEND=database (jobs and the shared short-lived state in the
// database): JobsModule and SharedStateModule read it when the platform module loads, so it must be set before any app
// module is imported. Each spec file has its own process.env.
process.env.STATE_BACKEND = 'database';
