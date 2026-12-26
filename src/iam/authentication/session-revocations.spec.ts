import { isAccessTokenRevoked, SessionRevocations } from './session-revocations';

describe('isAccessTokenRevoked', () => {
  const claims = { sub: 'user-1', sid: 'session-1', sgen: 2 };

  it('keeps a token of a live session in the current generation', () => {
    expect(isAccessTokenRevoked(claims, false, 2)).toBe(false);
  });

  it('refuses a token of a signed-out session', () => {
    expect(isAccessTokenRevoked(claims, true, 2)).toBe(true);
  });

  it('refuses a token from before every session of the user was ended', () => {
    expect(isAccessTokenRevoked(claims, false, 3)).toBe(true);
  });

  it('reads a token without a generation as generation 0', () => {
    const legacy = { sub: 'user-1' };
    expect(isAccessTokenRevoked(legacy, false, 0)).toBe(false);
    expect(isAccessTokenRevoked(legacy, false, 1)).toBe(true);
  });
});

describe('SessionRevocations', () => {
  const build = () => {
    const keys = {
      set: jest.fn(),
      get: jest.fn(),
      getMany: jest.fn(),
      increment: jest.fn(),
    };
    return { keys, revocations: new SessionRevocations(keys as never, { accessTokenTtl: 3_600 } as never) };
  };

  it("checks a token's session and its user's generation in one read", async () => {
    const { keys, revocations } = build();
    keys.getMany.mockResolvedValueOnce(['2', null]).mockResolvedValueOnce(['2', '1']).mockResolvedValueOnce([null]);

    await expect(revocations.isRevoked({ sub: 'u1', sid: 's1', sgen: 2 })).resolves.toBe(false);
    await expect(revocations.isRevoked({ sub: 'u1', sid: 's1', sgen: 2 })).resolves.toBe(true);
    await expect(revocations.isRevoked({ sub: 'u1' })).resolves.toBe(false);

    expect(keys.getMany.mock.calls).toEqual([
      [['auth:session-generation:u1', 'auth:session-revoked:s1']],
      [['auth:session-generation:u1', 'auth:session-revoked:s1']],
      [['auth:session-generation:u1']],
    ]);
  });

  it('keeps a signed-out session as long as an access token lives, and a generation forever', async () => {
    const { keys, revocations } = build();
    keys.get.mockResolvedValueOnce('3').mockResolvedValueOnce(null);

    await revocations.revokeSession('s1');
    await revocations.revokeAllSessions('u1');

    expect(keys.set).toHaveBeenCalledWith('auth:session-revoked:s1', '1', 3_600_000);
    expect(keys.increment).toHaveBeenCalledWith([{ key: 'auth:session-generation:u1' }]);
    await expect(revocations.generation('u1')).resolves.toBe(3);
    await expect(revocations.generation('u2')).resolves.toBe(0);
  });
});
