import { Prisma } from '../generated/prisma/client';
import { phoneNumberChangingFor } from './phone-number-changes';

/** A MySQL transaction holding the user's current number. */
function fakeDb(current: string | null | undefined) {
  const db: Record<string, unknown> = {
    $queryRaw: jest.fn(async () => (current === undefined ? [] : [{ phoneNumber: current }])),
  };
  db.$transaction = jest.fn(async (work: (tx: unknown) => unknown) => work(db));
  return { db: db as never as Prisma.TransactionClient, fake: db as Record<string, jest.Mock> };
}

const cleared = { phoneVerifiedAt: null, phoneVerifiedNumber: null };

describe('PhoneNumberChanges on PostgreSQL', () => {
  it('writes the update as it is: the trigger clears the verification', async () => {
    const db = {} as Prisma.TransactionClient;
    const write = jest.fn(async () => 'updated');

    await phoneNumberChangingFor('postgresql').update(db, 'u1', { phoneNumber: '+233244000001' }, write);

    expect(write).toHaveBeenCalledWith(db, { phoneNumber: '+233244000001' });
  });
});

describe('PhoneNumberChanges on MySQL', () => {
  const phones = phoneNumberChangingFor('mysql');
  const written = async (current: string | null | undefined, data: Prisma.UserUpdateInput) => {
    const { db, fake } = fakeDb(current);
    const write = jest.fn(async (_tx: unknown, changes: Prisma.UserUpdateInput) => changes);
    const result = await phones.update(db, 'u1', data, write);
    return { result, fake };
  };

  it("clears a changed number's verification, whatever the update sets for it, under the row lock", async () => {
    const verifiedAt = new Date();
    const { result, fake } = await written('+233244000001', {
      phoneNumber: '+233244000002',
      phoneVerifiedAt: verifiedAt,
      phoneVerifiedNumber: '+233244000002',
    });

    expect(result).toEqual({ phoneNumber: '+233244000002', ...cleared });
    expect((fake.$queryRaw.mock.calls[0][0] as Prisma.Sql).sql).toBe(
      'SELECT "phoneNumber" FROM "User" WHERE "id" = ? FOR UPDATE',
    );
  });

  it.each([
    ['a number removed', '+233244000001', { phoneNumber: null }],
    ['a first number', null, { phoneNumber: '+233244000001' }],
    ['a number set with { set }', '+233244000001', { phoneNumber: { set: '+233244000003' } }],
  ])('clears the verification for %s', async (_case, current, data) => {
    const { result } = await written(current, data);

    expect(result).toEqual({ ...data, ...cleared });
  });

  it('keeps the verification when the number stays the same', async () => {
    const { result } = await written('+233244000001', { phoneNumber: '+233244000001', name: 'Ama' });

    expect(result).toEqual({ phoneNumber: '+233244000001', name: 'Ama' });
  });

  it('runs an update without a phone number as it is, outside any transaction', async () => {
    const { result, fake } = await written('+233244000001', { name: 'Ama' });

    expect(result).toEqual({ name: 'Ama' });
    expect(fake.$transaction).not.toHaveBeenCalled();
    expect(fake.$queryRaw).not.toHaveBeenCalled();
  });
});
