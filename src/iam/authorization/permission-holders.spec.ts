import { activePermissionHolders } from './permission-holders';

const member = (id: string, role: { key: string; permissions: unknown }) => ({
  id,
  email: `${id}@shop.test`,
  storeMemberships: [{ role }],
});

describe('activePermissionHolders', () => {
  it('returns the active staff whose role holds the permission, the Owner always, in id order', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValue([
        member('cashier1', { key: 'CASHIER', permissions: ['order.counter_sale'] }),
        member('manager1', { key: 'MANAGER', permissions: ['order.refund', 'order.view'] }),
        member('owner1', { key: 'OWNER', permissions: [] }),
        member('support1', { key: 'SUPPORT', permissions: null }),
      ]);

    await expect(activePermissionHolders({ user: { findMany } } as never, 'order.refund')).resolves.toEqual([
      { id: 'manager1', email: 'manager1@shop.test' },
      { id: 'owner1', email: 'owner1@shop.test' },
    ]);
    expect(findMany).toHaveBeenCalledWith({
      where: { isActive: true, storeMemberships: { some: {} } },
      select: {
        id: true,
        email: true,
        storeMemberships: { select: { role: { select: { key: true, permissions: true } } } },
      },
      orderBy: { id: 'asc' },
    });
  });

  it('refuses a role whose stored permissions are not a list', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValue([member('odd1', { key: 'CUSTOM', permissions: { 0: 'order.refund' } })]);

    await expect(activePermissionHolders({ user: { findMany } } as never, 'order.refund')).rejects.toThrow(
      'StaffRole.permissions is not a list of strings',
    );
  });
});
