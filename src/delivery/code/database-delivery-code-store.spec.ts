import { fakeStateEntries } from '../../../test/helpers/state-entries.fake';
import { deliveryCodeKey } from './delivery-code';
import { DatabaseDeliveryCodeStore } from './database-delivery-code-store';

const NOW = Date.parse('2026-12-26T10:00:00.000Z');
const DAY = 86_400_000;
const FIRST = String(NOW - 60_000);
const SECOND = String(NOW);

describe('DatabaseDeliveryCodeStore', () => {
  const build = () => {
    const entries = fakeStateEntries();
    return { entries, store: new DatabaseDeliveryCodeStore(entries) };
  };
  const advance = (ms: number) => jest.setSystemTime(Date.now() + ms);

  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(() => jest.useRealTimers());

  it('matches the code of the dispatch it was issued for, and keeps it (the delivery may still fail)', async () => {
    const { store } = build();
    await store.issue('ship1', FIRST, 'right');

    await expect(store.check('ship1', FIRST, 'right')).resolves.toEqual({ result: 'MATCH' });
    await expect(store.check('ship1', FIRST, 'right')).resolves.toEqual({ result: 'MATCH' });
    await expect(store.check('ship1', SECOND, 'right')).resolves.toEqual({ result: 'NOT_ISSUED' });
    await expect(store.check('ship2', FIRST, 'right')).resolves.toEqual({ result: 'NOT_ISSUED' });
  });

  it('locks after five wrong entries, even for the right code, until the next dispatch', async () => {
    const { store } = build();
    await store.issue('ship1', FIRST, 'right');

    for (const attemptsLeft of [4, 3, 2, 1]) {
      await expect(store.check('ship1', FIRST, 'wrong')).resolves.toEqual({ result: 'MISMATCH', attemptsLeft });
    }
    await expect(store.check('ship1', FIRST, 'wrong')).resolves.toEqual({ result: 'LOCKED' });
    await expect(store.check('ship1', FIRST, 'right')).resolves.toEqual({ result: 'LOCKED' });

    await store.issue('ship1', SECOND, 'next');
    await expect(store.check('ship1', SECOND, 'next')).resolves.toEqual({ result: 'MATCH' });
    await expect(store.check('ship1', FIRST, 'right')).resolves.toEqual({ result: 'NOT_ISSUED' });
  });

  it('keeps the code, its attempts and its lock when the same dispatch is issued again (a retried SMS job)', async () => {
    const { store } = build();
    await store.issue('ship1', FIRST, 'right');
    for (let i = 0; i < 5; i++) await store.check('ship1', FIRST, 'wrong');

    await store.issue('ship1', FIRST, 'right');

    await expect(store.check('ship1', FIRST, 'right')).resolves.toEqual({ result: 'LOCKED' });
  });

  it('lets a code expire 7 days after it was issued; wrong entries do not extend it', async () => {
    const { store } = build();
    await store.issue('ship1', FIRST, 'right');
    advance(7 * DAY - 1);
    await store.check('ship1', FIRST, 'wrong');
    advance(1);

    await expect(store.check('ship1', FIRST, 'right')).resolves.toEqual({ result: 'NOT_ISSUED' });
  });

  it('keys the row by a digest of the shipment, never its id', async () => {
    const { entries, store } = build();

    await store.issue('ship1', FIRST, 'right');

    expect([...entries.rows.keys()]).toEqual([deliveryCodeKey('ship1')]);
    expect([...entries.rows.keys()][0]).not.toContain('ship1');
  });
});
