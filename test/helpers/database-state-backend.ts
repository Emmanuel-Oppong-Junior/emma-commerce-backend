// Imported first by a spec that runs with the database job queue: JobsModule reads STATE_BACKEND when the platform
// module loads, so it must be set before any app module is imported. Each spec file has its own process.env.
process.env.STATE_BACKEND = 'database';
