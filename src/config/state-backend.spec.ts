import { ConfigModule } from '@nestjs/config';
import { loadedStateBackend, selectStateBackend } from './state-backend';

describe('selectStateBackend', () => {
  it('keeps Redis when STATE_BACKEND is unset', () => {
    expect(selectStateBackend(undefined)).toBe('redis');
  });

  it.each(['redis', 'database'] as const)('selects %s', (backend) => {
    expect(selectStateBackend(backend)).toBe(backend);
  });

  it.each(['postgres', 'Database', ''])('refuses %j instead of falling back to a backend', (value) => {
    expect(() => selectStateBackend(value)).toThrow(/Unknown STATE_BACKEND .*redis, database/);
  });
});

describe('loadedStateBackend', () => {
  const configured = process.env.STATE_BACKEND;

  beforeAll(() => ConfigModule.forRoot({ ignoreEnvFile: true }));

  afterEach(() => {
    if (configured === undefined) delete process.env.STATE_BACKEND;
    else process.env.STATE_BACKEND = configured;
  });

  it('reads STATE_BACKEND once the env is loaded', async () => {
    process.env.STATE_BACKEND = 'database';
    await expect(loadedStateBackend()).resolves.toBe('database');
    delete process.env.STATE_BACKEND;
    await expect(loadedStateBackend()).resolves.toBe('redis');
  });

  it('refuses an unknown backend', async () => {
    process.env.STATE_BACKEND = 'memory';
    await expect(loadedStateBackend()).rejects.toThrow('Unknown STATE_BACKEND "memory"');
  });
});
