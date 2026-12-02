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
  it('requires a key in production once the activity service is a separate service', () => {
    const env = { NODE_ENV: 'production', ACTIVITY_SERVICE_URL: 'https://a:3001' };
    expect(() => resolveInternalServiceKey(env)).toThrow(/required/);
    expect(resolveInternalServiceKey({ ...env, INTERNAL_SERVICE_KEY: key })).toBe(key);
  });
  it('generates one stable random key per process for the single-process mode', () => {
    const a = resolveInternalServiceKey({});
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(resolveInternalServiceKey({ NODE_ENV: 'development' })).toBe(a);
  });
});

describe('resolveActivityServiceUrl', () => {
  it('is null when unset (own loopback is used in the single process)', () => {
    expect(resolveActivityServiceUrl({})).toBeNull();
    expect(resolveActivityServiceUrl({ NODE_ENV: 'production' })).toBeNull();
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
