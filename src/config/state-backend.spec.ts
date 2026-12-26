import { selectStateBackend } from './state-backend';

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
