import { deliveryCodeKey } from './delivery-code';
import { RedisDeliveryCodeStore } from './delivery-code-store';

describe('RedisDeliveryCodeStore', () => {
  const redis = { eval: jest.fn() };
  const store = new RedisDeliveryCodeStore(redis as never);

  beforeEach(() => redis.eval.mockReset());

  it('issues the hash for the dispatch under the shipment digest, for 7 days', async () => {
    redis.eval.mockResolvedValue(1);

    await store.issue('ship1', '1766743200000', 'hash');

    expect(redis.eval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      deliveryCodeKey('ship1'),
      '1766743200000',
      'hash',
      7 * 24 * 60 * 60 * 1000,
    );
  });

  it('checks the code with 5 wrong entries allowed', async () => {
    redis.eval.mockResolvedValue([0, 0]);

    await expect(store.check('ship1', '1766743200000', 'hash')).resolves.toEqual({ result: 'MATCH' });

    expect(redis.eval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      deliveryCodeKey('ship1'),
      '1766743200000',
      'hash',
      5,
    );
  });

  it.each([
    [[1, 0], { result: 'NOT_ISSUED' }],
    [[2, 0], { result: 'LOCKED' }],
    [[3, 2], { result: 'MISMATCH', attemptsLeft: 2 }],
  ])('maps %p to %p', async (reply, outcome) => {
    redis.eval.mockResolvedValue(reply);
    await expect(store.check('ship1', '1766743200000', 'hash')).resolves.toEqual(outcome);
  });

  it('fails on a status it does not know', async () => {
    redis.eval.mockResolvedValue([9, 0]);
    await expect(store.check('ship1', '1766743200000', 'hash')).rejects.toThrow(
      'Unexpected delivery code check status 9',
    );
  });
});
