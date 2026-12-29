// Imported first by a spec that proves STATE_BACKEND=database needs no Redis: the backend, and no Redis setting at all,
// before any app module loads (the platform module validates the env when it is imported). Each spec file has its own
// process.env.
process.env.STATE_BACKEND = 'database';
for (const key of ['REDIS_HOST', 'REDIS_PORT', 'REDIS_PASSWORD', 'REDIS_DB']) delete process.env[key];
