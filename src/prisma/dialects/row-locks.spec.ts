import { rowLock } from './row-locks';

describe('rowLock', () => {
  it('locks for update with FOR UPDATE on both databases', () => {
    expect(rowLock('update', 'postgresql').sql).toBe('FOR UPDATE');
    expect(rowLock('update', 'mysql').sql).toBe('FOR UPDATE');
  });

  it('takes a shared lock with FOR SHARE on PostgreSQL and LOCK IN SHARE MODE on MySQL, which MariaDB knows too', () => {
    expect(rowLock('share', 'postgresql').sql).toBe('FOR SHARE');
    expect(rowLock('share', 'mysql').sql).toBe('LOCK IN SHARE MODE');
  });

  it('keeps FOR NO KEY UPDATE on PostgreSQL and locks exclusively on MySQL, which has no weaker update lock', () => {
    expect(rowLock('noKeyUpdate', 'postgresql').sql).toBe('FOR NO KEY UPDATE');
    expect(rowLock('noKeyUpdate', 'mysql').sql).toBe('FOR UPDATE');
  });
});
