import { threadpoolSize } from './threadpool-size';

describe('threadpoolSize', () => {
  it('uses one thread per CPU', () => {
    expect(threadpoolSize(undefined, 8)).toBe('8');
  });

  it("never goes below libuv's default of 4", () => {
    expect(threadpoolSize(undefined, 2)).toBe('4');
    expect(threadpoolSize('', 1)).toBe('4');
  });

  it('keeps a size set in the environment', () => {
    expect(threadpoolSize('16', 2)).toBe('16');
  });
});
