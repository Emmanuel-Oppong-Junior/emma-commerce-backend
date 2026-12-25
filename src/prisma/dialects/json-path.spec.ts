import { jsonPath } from './json-path';

describe('jsonPath', () => {
  it('gives PostgreSQL the keys', () => {
    expect(jsonPath(['details', 'to'], 'postgresql')).toEqual(['details', 'to']);
  });

  it('gives MySQL a JSONPath, quoting keys that are not plain names', () => {
    expect(jsonPath(['adjustmentReason'], 'mysql')).toBe('$.adjustmentReason');
    expect(jsonPath(['lines', 'serial count', 'a"b'], 'mysql')).toBe('$.lines."serial count"."a\\"b"');
  });
});
