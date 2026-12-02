const base = {
  NODE_ENV: 'development',
  ACTIVITY_SERVICE_URL: 'http://127.0.0.1:3001',
  VERIFICATION_SERVICE_URL: 'http://127.0.0.1:3002',
  GATEWAY_SIGNING_KEY: 'Zk3pQ8vLm2Xn9RtYb7Wc4HdJs6FgA1eU',
};
// @nestjs/throttler (CommonJS) must load before the ESM @nestjs/common that the bootstrap imports, or Node reports a
// require(esm) cycle under Jest; so it is imported first, lazily (same order as rate-limiter.spec.ts).
const start = async (env: Record<string, string | undefined>) => {
  await import('@nestjs/throttler');
  const { createGatewayApp } = await import('./gateway.bootstrap.js');
  return createGatewayApp({ ...env }, { logger: false });
};

// Every case must fail during configuration, before Nest creates anything or anything listens.
describe('createGatewayApp refuses unsafe startup (NFR-005, NFR-033)', () => {
  it('refuses a partial TLS set', async () => {
    await expect(start({ ...base, TLS_CA_FILE: '/nowhere/ca.pem' })).rejects.toThrow(/tls\.partialConfig/);
    await expect(start({ ...base, TLS_CERT_FILE: '/x', TLS_KEY_FILE: '/y' })).rejects.toThrow(/tls\.partialConfig/);
  });

  it('refuses plaintext in production and when TLS_REQUIRED=true', async () => {
    const prod = {
      ...base,
      NODE_ENV: 'production',
      ACTIVITY_SERVICE_URL: 'https://a:3001',
      VERIFICATION_SERVICE_URL: 'https://v:3002',
    };
    await expect(start(prod)).rejects.toThrow(/tls\.requiredInProduction/);
    await expect(start({ ...base, TLS_REQUIRED: 'true' })).rejects.toThrow(/tls\.requiredInProduction/);
  });

  it('refuses a missing or unknown NODE_ENV (M1) and disabled rate limiting in production (M2)', async () => {
    for (const nodeEnv of [undefined, '', 'prod', 'Production', 'staging'])
      await expect(start({ ...base, NODE_ENV: nodeEnv })).rejects.toThrow(/NODE_ENV must be one of/);
    await expect(
      start({
        ...base,
        NODE_ENV: 'production',
        ACTIVITY_SERVICE_URL: 'https://a:3001',
        VERIFICATION_SERVICE_URL: 'https://v:3002',
        RATE_LIMIT_ENABLED: 'false',
      }),
    ).rejects.toThrow(/RATE_LIMIT_ENABLED must not be "false" in production/);
  });
});
