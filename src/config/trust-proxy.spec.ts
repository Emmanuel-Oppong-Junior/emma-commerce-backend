import { parseTrustProxy } from './trust-proxy';

describe('parseTrustProxy', () => {
  it('reads a hop count', () => {
    expect(parseTrustProxy('2')).toBe(2);
    expect(parseTrustProxy('0')).toBe(0);
  });

  it('reads a list of addresses, ranges and named ranges', () => {
    expect(parseTrustProxy(' loopback , 10.0.0.0/8,fd00::/8, 192.168.1.10 ')).toEqual([
      'loopback',
      '10.0.0.0/8',
      'fd00::/8',
      '192.168.1.10',
    ]);
  });

  it.each(['true', 'false', '11', '10.0.0.0/33', '::1/129', 'proxy.internal', '10.0.0.1/8/2', ',', ''])(
    'refuses %j',
    (value) => {
      expect(parseTrustProxy(value)).toBeNull();
    },
  );
});
