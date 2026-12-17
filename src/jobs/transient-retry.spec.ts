import { Prisma } from '../generated/prisma/client';
import { isTransientDatabaseError, retryTransientDatabaseErrors } from './transient-retry';

const known = (code: string) => new Prisma.PrismaClientKnownRequestError('failed', { code, clientVersion: 'test' });

describe('isTransientDatabaseError', () => {
  it.each(['P2024', 'P2028', 'P1001', 'P1002', 'P1008', 'P1017'])('treats %s as transient', (code) => {
    expect(isTransientDatabaseError(known(code))).toBe(true);
  });

  it.each(['P2002', 'P2025', 'P2034'])('treats %s as a real failure', (code) => {
    expect(isTransientDatabaseError(known(code))).toBe(false);
  });

  it('treats a pool connect timeout from the driver as transient', () => {
    expect(isTransientDatabaseError(new Error('timeout exceeded when trying to connect'))).toBe(true);
  });

  it('treats any other error as a real failure', () => {
    expect(isTransientDatabaseError(new Error('Unknown maintenance job'))).toBe(false);
    expect(isTransientDatabaseError('P2024')).toBe(false);
  });
});

describe('retryTransientDatabaseErrors', () => {
  const options = () => ({ delaysMs: [5, 15], onRetry: jest.fn(), sleep: jest.fn().mockResolvedValue(undefined) });

  it('waits each delay in turn and returns the first success', async () => {
    const opts = options();
    const work = jest
      .fn()
      .mockRejectedValueOnce(known('P2024'))
      .mockRejectedValueOnce(known('P2028'))
      .mockResolvedValue(7);

    await expect(retryTransientDatabaseErrors(work, opts)).resolves.toBe(7);

    expect(work).toHaveBeenCalledTimes(3);
    expect(opts.sleep.mock.calls).toEqual([[5], [15]]);
    expect(opts.onRetry.mock.calls.map(([, retry]) => retry)).toEqual([1, 2]);
  });

  it('rethrows the last transient error once the delays are spent', async () => {
    const error = known('P2024');
    const work = jest.fn().mockRejectedValue(error);

    await expect(retryTransientDatabaseErrors(work, options())).rejects.toBe(error);
    expect(work).toHaveBeenCalledTimes(3);
  });

  it('rethrows any other error at once', async () => {
    const error = known('P2002');
    const opts = options();

    await expect(retryTransientDatabaseErrors(jest.fn().mockRejectedValue(error), opts)).rejects.toBe(error);
    expect(opts.sleep).not.toHaveBeenCalled();
  });
});
