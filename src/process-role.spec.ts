import { selectProcessRole } from './process-role';

describe('selectProcessRole', () => {
  it('starts the API when neither ROLE nor --role is given', () => {
    expect(selectProcessRole(undefined, ['node', 'dist/main'])).toBe('api');
  });

  it.each(['api', 'worker', 'all'] as const)('starts the %s role from ROLE', (role) => {
    expect(selectProcessRole(role, [])).toBe(role);
  });

  it('lets --role override ROLE', () => {
    expect(selectProcessRole('api', ['node', 'dist/main', '--role=worker'])).toBe('worker');
  });

  it('starts the API and the worker in one process with --role=all', () => {
    expect(selectProcessRole(undefined, ['node', 'dist/main', '--role=all'])).toBe('all');
  });

  it.each([
    ['ROLE', 'wrker', []],
    ['--role', undefined, ['--role=scheduler']],
    ['an empty ROLE', '', []],
    ['a ROLE in capitals', 'ALL', []],
  ])('rejects an unknown role from %s', (_source, variable, args) => {
    expect(() => selectProcessRole(variable, args)).toThrow(/Unknown process role .*api, worker, all/);
  });
});
