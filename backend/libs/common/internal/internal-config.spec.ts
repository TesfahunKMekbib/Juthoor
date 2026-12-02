import { InternalConfigError, resolveActivityServiceUrl, resolveInternalServiceKey } from './internal-config.js';

describe('resolveInternalServiceKey', () => {
  const key = 'Zk3pQ8vLm2Xn9RtYb7Wc4HdJs6FgA1eU';
  it('uses the configured key', () => {
    expect(resolveInternalServiceKey({ INTERNAL_SERVICE_KEY: ` ${key} ` })).toBe(key);
  });
  it('rejects a short key everywhere, never replacing it silently', () => {
    expect(() => resolveInternalServiceKey({ INTERNAL_SERVICE_KEY: 'short' })).toThrow(InternalConfigError);
    expect(() => resolveInternalServiceKey({ INTERNAL_SERVICE_KEY: 'short', NODE_ENV: 'production' })).toThrow(
      InternalConfigError,
    );
  });
  it('rejects a low-entropy key: one repeated character or too few distinct characters', () => {
    expect(() => resolveInternalServiceKey({ INTERNAL_SERVICE_KEY: 'a'.repeat(40) })).toThrow(/predictable/);
    expect(() => resolveInternalServiceKey({ INTERNAL_SERVICE_KEY: 'abcabcabc'.repeat(5) })).toThrow(/predictable/);
  });
  it('is required in every environment: there is no generated fallback between separate processes', () => {
    for (const env of [{}, { NODE_ENV: 'production' }, { NODE_ENV: 'development' }, { INTERNAL_SERVICE_KEY: '  ' }])
      expect(() => resolveInternalServiceKey(env)).toThrow(/INTERNAL_SERVICE_KEY is required/);
  });
  it('never echoes the key in an error', () => {
    expect(() => resolveInternalServiceKey({ INTERNAL_SERVICE_KEY: 'sekret' })).not.toThrow(/sekret/);
  });
});

describe('resolveActivityServiceUrl', () => {
  it('is required in every environment (no own-loopback fallback)', () => {
    expect(() => resolveActivityServiceUrl({})).toThrow(/ACTIVITY_SERVICE_URL is required/);
    expect(() => resolveActivityServiceUrl({ NODE_ENV: 'production' })).toThrow(/required/);
  });
  it('must be https in production (NFR-005)', () => {
    expect(() => resolveActivityServiceUrl({ NODE_ENV: 'production', ACTIVITY_SERVICE_URL: 'http://a:3001' })).toThrow(
      /https/,
    );
    expect(resolveActivityServiceUrl({ NODE_ENV: 'production', ACTIVITY_SERVICE_URL: 'https://a:3001/' })).toBe(
      'https://a:3001',
    );
  });
  it('accepts http outside production and rejects other schemes or garbage', () => {
    expect(resolveActivityServiceUrl({ ACTIVITY_SERVICE_URL: 'http://localhost:3001' })).toBe('http://localhost:3001');
    expect(() => resolveActivityServiceUrl({ ACTIVITY_SERVICE_URL: 'file:///etc/passwd' })).toThrow(/http or https/);
    expect(() => resolveActivityServiceUrl({ ACTIVITY_SERVICE_URL: 'not a url' })).toThrow(/valid URL/);
  });
});
