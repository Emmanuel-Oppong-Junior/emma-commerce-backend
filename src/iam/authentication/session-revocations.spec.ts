import { isAccessTokenRevoked } from './session-revocations';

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
