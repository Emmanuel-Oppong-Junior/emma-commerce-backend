import { VelocityCounter } from './velocity-counter';

describe('VelocityCounter', () => {
  const build = () => {
    const keys = { getMany: jest.fn(), increment: jest.fn() };
    return { keys, counter: new VelocityCounter(keys as never) };
  };

  it('reads every counter in one go, 0 for a counter with no hits in its window', async () => {
    const { keys, counter } = build();
    keys.getMany.mockResolvedValue(['3', null]);

    await expect(counter.read(['velocity:A:x', 'velocity:B:x'])).resolves.toEqual([3, 0]);
    expect(keys.getMany).toHaveBeenCalledWith(['velocity:A:x', 'velocity:B:x']);
  });

  it("counts an event's counters in one step, each with its window", async () => {
    const { keys, counter } = build();
    keys.increment.mockResolvedValue([1, 4]);

    await expect(
      counter.increment([
        { key: 'velocity:A:x', windowSeconds: 3_600 },
        { key: 'velocity:B:x', windowSeconds: 86_400 },
      ]),
    ).resolves.toEqual([1, 4]);
    expect(keys.increment).toHaveBeenCalledWith([
      { key: 'velocity:A:x', windowMs: 3_600_000 },
      { key: 'velocity:B:x', windowMs: 86_400_000 },
    ]);
  });
});
