import { GatewayConfigError, loadGatewayConfig } from './gateway-config.js';

const KEY = 'gateway-signing-key-0123456789abcdef';
const base = {
  ACTIVITY_SERVICE_URL: 'http://activity:3001',
  VERIFICATION_SERVICE_URL: 'http://verification:3002',
  GATEWAY_SIGNING_KEY: KEY,
};

describe('gateway configuration (plan sections 3.1, 5, 5.1)', () => {
  it('uses the plan defaults', () => {
    const c = loadGatewayConfig(base);
    expect(c.port).toBe(3000);
    expect(c.rateLimit).toEqual({ enabled: true, participantPerMin: 120, submitPerMin: 20, anonIpPerMin: 3000 });
    // 6 files x 8 MB + 1 MB multipart overhead
    expect(c.maxBodyBytes).toBe(6 * 8 * 1024 * 1024 + 1024 * 1024);
    expect(c.activityServiceUrl.origin).toBe('http://activity:3001');
    expect(c.verificationServiceUrl.origin).toBe('http://verification:3002');
    expect(c.upstreamCa).toBeUndefined();
    expect(c.upstreamTimeoutMs).toBe(30_000);
    expect(c.requestTimeoutMs).toBe(120_000);
  });

  it('reads overrides and derives the body cap from the upload settings', () => {
    const c = loadGatewayConfig({
      ...base,
      PORT: '8080',
      RATE_LIMIT_ENABLED: 'false',
      RATE_LIMIT_PARTICIPANT_PER_MIN: '5',
      UPSTREAM_TIMEOUT_MS: '5000',
      REQUEST_TIMEOUT_MS: '9000',
      UPLOAD_MAX_FILES: '2',
      UPLOAD_MAX_FILE_MB: '1',
    });
    expect(c.port).toBe(8080);
    expect(c.rateLimit.enabled).toBe(false);
    expect(c.rateLimit.participantPerMin).toBe(5);
    expect(c.upstreamTimeoutMs).toBe(5000);
    expect(c.requestTimeoutMs).toBe(9000);
    expect(c.maxBodyBytes).toBe(3 * 1024 * 1024);
  });

  it('reports every bad variable by name without echoing secrets', () => {
    try {
      loadGatewayConfig({
        ACTIVITY_SERVICE_URL: 'ftp://x',
        GATEWAY_SIGNING_KEY: 'topsecret',
        RATE_LIMIT_ENABLED: 'maybe',
        RATE_LIMIT_SUBMIT_PER_MIN: '0',
        PORT: 'x',
      });
      throw new Error('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(GatewayConfigError);
      const m = (e as GatewayConfigError).message;
      for (const n of [
        'ACTIVITY_SERVICE_URL',
        'GATEWAY_SIGNING_KEY',
        'RATE_LIMIT_ENABLED',
        'RATE_LIMIT_SUBMIT_PER_MIN',
        'PORT',
      ])
        expect(m).toContain(n);
      expect(m).not.toContain('topsecret');
    }
  });

  it('refuses to disable rate limiting in production (M2, NFR-033) but allows it elsewhere', () => {
    const prod = {
      ...base,
      NODE_ENV: 'production',
      ACTIVITY_SERVICE_URL: 'https://activity:3001',
      VERIFICATION_SERVICE_URL: 'https://verification:3002',
    };
    expect(() => loadGatewayConfig({ ...prod, RATE_LIMIT_ENABLED: 'false' })).toThrow(
      /RATE_LIMIT_ENABLED must not be "false" in production/,
    );
    expect(loadGatewayConfig({ ...prod, RATE_LIMIT_ENABLED: 'true' }).rateLimit.enabled).toBe(true);
    expect(loadGatewayConfig({ ...prod }).rateLimit.enabled).toBe(true);
    expect(loadGatewayConfig({ ...base, NODE_ENV: 'development', RATE_LIMIT_ENABLED: 'false' }).rateLimit.enabled).toBe(
      false,
    );
  });

  it('rejects a low-entropy signing key (L2)', () => {
    expect(() => loadGatewayConfig({ ...base, GATEWAY_SIGNING_KEY: 'ab'.repeat(20) })).toThrow(/too predictable/);
  });

  it('requires the upstream URL, and a valid one', () => {
    expect(() => loadGatewayConfig({ GATEWAY_SIGNING_KEY: KEY })).toThrow(/ACTIVITY_SERVICE_URL is required/);
    expect(() =>
      loadGatewayConfig({ GATEWAY_SIGNING_KEY: KEY, ACTIVITY_SERVICE_URL: base.ACTIVITY_SERVICE_URL }),
    ).toThrow(/VERIFICATION_SERVICE_URL is required/);
    expect(() => loadGatewayConfig({ ...base, ACTIVITY_SERVICE_URL: 'not a url' })).toThrow(/valid URL/);
  });

  it('requires an https upstream in production (NFR-005)', () => {
    expect(() => loadGatewayConfig({ ...base, NODE_ENV: 'production' })).toThrow(/https in production/);
    expect(() =>
      loadGatewayConfig({ ...base, NODE_ENV: 'production', ACTIVITY_SERVICE_URL: 'https://activity:3001' }),
    ).toThrow(/VERIFICATION_SERVICE_URL must be https in production/);
    expect(() =>
      loadGatewayConfig({
        ...base,
        NODE_ENV: 'production',
        ACTIVITY_SERVICE_URL: 'https://activity:3001',
        VERIFICATION_SERVICE_URL: 'https://verification:3002',
      }),
    ).not.toThrow();
  });

  it('loads the CA for an https upstream and fails on an unreadable or empty file', () => {
    const env = { ...base, ACTIVITY_SERVICE_URL: 'https://activity:3001', TLS_CA_FILE: '/certs/ca.pem' };
    expect(loadGatewayConfig(env, () => Buffer.from('CA')).upstreamCa?.toString()).toBe('CA');
    expect(() =>
      loadGatewayConfig(env, () => {
        throw new Error('ENOENT /certs/ca.pem');
      }),
    ).toThrow(/TLS_CA_FILE points to a file that cannot be read/);
    expect(() => loadGatewayConfig(env, () => Buffer.alloc(0))).toThrow(/empty/);
  });
});
