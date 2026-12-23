import { SignInAudit, signInClient } from './sign-in-audit';

describe('SignInAudit', () => {
  const build = (membership: { id: string } | null) => {
    const prisma = { storeMembership: { findFirst: jest.fn().mockResolvedValue(membership) } };
    const audit = { log: jest.fn() };
    return { signInAudit: new SignInAudit(prisma as never, audit as never), audit };
  };

  it("records a staff account's sign-in event with the method and client, the account as record and actor", async () => {
    const { signInAudit, audit } = build({ id: 'm1' });

    await signInAudit.record('u1', 'SIGN_IN', {
      method: 'PASSWORD',
      secondFactor: true,
      client: { ip: '203.0.113.7', userAgent: 'Firefox' },
    });

    expect(audit.log).toHaveBeenCalledWith({
      entity: 'User',
      entityId: 'u1',
      action: 'SIGN_IN',
      userId: 'u1',
      details: { method: 'PASSWORD', secondFactor: true, ip: '203.0.113.7', userAgent: 'Firefox' },
    });
  });

  it('leaves customer accounts out of the trail', async () => {
    const { signInAudit, audit } = build(null);

    await signInAudit.record('u1', 'SIGN_OUT');

    expect(audit.log).not.toHaveBeenCalled();
  });

  it('reads the address and a capped user agent from the request', () => {
    expect(signInClient({ ip: '198.51.100.4', headers: { 'user-agent': 'x'.repeat(500) } })).toEqual({
      ip: '198.51.100.4',
      userAgent: 'x'.repeat(200),
    });
    expect(signInClient({ ip: undefined, headers: {} } as never)).toEqual({});
    expect(signInClient(undefined)).toEqual({});
  });
});
