import { statisticsRefresh } from './statistics-refresh';

describe('statisticsRefresh', () => {
  it('analyzes the whole database on PostgreSQL', () => {
    expect(statisticsRefresh('postgresql')?.sql).toBe('ANALYZE');
  });

  it('leaves MySQL to recalculate its statistics itself', () => {
    expect(statisticsRefresh('mysql')).toBeNull();
  });
});
