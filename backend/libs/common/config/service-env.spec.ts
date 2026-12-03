import {
  applyServiceDefaults,
  assertNodeEnv,
  requireMongoUri,
  runConfigChecks,
  SERVICE_NAMES,
  SERVICE_PORTS,
  ServiceConfigError,
} from './service-env.js';

describe('applyServiceDefaults (plan section 5)', () => {
  it('gives each service its own port and broker identity in every environment', () => {
    for (const nodeEnv of ['production', 'test', undefined]) {
      const env: Record<string, string | undefined> = { NODE_ENV: nodeEnv };
      applyServiceDefaults(env, 'activity-service');
      expect(env).toMatchObject({
        PORT: '3001',
        BROKER_GROUP_ID: 'activity-service',
        BROKER_SELF_PRODUCER: 'activity-service',
      });
      // no URL, database or broker default outside development
      expect(env['MONGODB_URI']).toBeUndefined();
      expect(env['BROKER_BROKERS']).toBeUndefined();
    }
    expect(Object.values(SERVICE_PORTS)).toEqual([3000, 3001, 3002]);
  });

  it('adds the localhost URLs, own database and broker only when NODE_ENV=development', () => {
    const a: Record<string, string | undefined> = { NODE_ENV: 'development' };
    expect(applyServiceDefaults(a, 'activity-service')).toEqual(
      expect.arrayContaining(['MONGODB_URI', 'BROKER_BROKERS', 'BROKER_SECURITY_PROTOCOL']),
    );
    expect(a['MONGODB_URI']).toMatch(/juthoor_activity$/);
    const v: Record<string, string | undefined> = { NODE_ENV: 'development' };
    applyServiceDefaults(v, 'verification-service');
    expect(v['MONGODB_URI']).toMatch(/juthoor_verification$/);
    expect(v['ACTIVITY_SERVICE_URL']).toBe('http://127.0.0.1:3001');
    const g: Record<string, string | undefined> = { NODE_ENV: 'development' };
    applyServiceDefaults(g, 'api-gateway');
    expect(g).toMatchObject({
      PORT: '3000',
      ACTIVITY_SERVICE_URL: 'http://127.0.0.1:3001',
      VERIFICATION_SERVICE_URL: 'http://127.0.0.1:3002',
    });
    expect(g['BROKER_GROUP_ID']).toBeUndefined();
  });

  it('never invents a secret, a broker provider or the dev participant flag', () => {
    for (const s of SERVICE_NAMES) {
      const env: Record<string, string | undefined> = { NODE_ENV: 'development' };
      applyServiceDefaults(env, s);
      for (const name of [
        'INTERNAL_SERVICE_KEY',
        'GATEWAY_SIGNING_KEY',
        'LOCATION_ENCRYPTION_KEY',
        'BROKER_PROVIDER',
        'JUTHOOR_DEV_PARTICIPANT',
        'GEMINI_API_KEY',
      ])
        expect(env[name]).toBeUndefined();
    }
  });

  it('keeps explicit values and treats blanks as unset', () => {
    const env: Record<string, string | undefined> = { NODE_ENV: 'development', PORT: '4000', MONGODB_URI: ' ' };
    const filled = applyServiceDefaults(env, 'activity-service');
    expect(env['PORT']).toBe('4000');
    expect(filled).not.toContain('PORT');
    expect(env['MONGODB_URI']).toMatch(/juthoor_activity$/);
  });
});

describe('runConfigChecks', () => {
  it('reports every problem at once, by variable name', () => {
    const fail = (msg: string) => () => {
      throw new Error(msg);
    };
    const list = () => {
      throw Object.assign(new Error('x'), { problems: ['A is bad', 'B is bad'] });
    };
    try {
      runConfigChecks('activity-service', [fail('KEY is required'), () => 1, list]);
      throw new Error('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(ServiceConfigError);
      expect((e as ServiceConfigError).problems).toEqual(['KEY is required', 'A is bad', 'B is bad']);
      expect((e as Error).message).toContain('activity-service');
    }
    expect(() => runConfigChecks('api-gateway', [() => 1])).not.toThrow();
  });
});

describe('assertNodeEnv (M1)', () => {
  it('accepts exactly development, test and production', () => {
    for (const v of ['development', 'test', 'production']) expect(() => assertNodeEnv({ NODE_ENV: v })).not.toThrow();
  });
  it('rejects unset, empty, other and differently-cased values', () => {
    for (const v of [undefined, '', ' ', 'prod', 'Production', 'staging', 'development '])
      expect(() => assertNodeEnv({ NODE_ENV: v })).toThrow(/NODE_ENV must be one of: development, test, production/);
  });
});

describe('requireMongoUri', () => {
  it('is required and must be a mongodb URI', () => {
    expect(() => requireMongoUri({})).toThrow(/required/);
    expect(() => requireMongoUri({ MONGODB_URI: 'http://x' })).toThrow(/mongodb/);
    expect(requireMongoUri({ MONGODB_URI: ' mongodb://h/db ' })).toBe('mongodb://h/db');
  });
  it('demands TLS in production unless the scheme is mongodb+srv (NFR-005)', () => {
    const prod = { NODE_ENV: 'production' };
    expect(() => requireMongoUri({ ...prod, MONGODB_URI: 'mongodb://h/db' })).toThrow(/TLS/);
    expect(() => requireMongoUri({ ...prod, MONGODB_URI: 'mongodb://h/db?tls=false' })).toThrow(/TLS/);
    expect(requireMongoUri({ ...prod, MONGODB_URI: 'mongodb://h/db?retryWrites=true&tls=true' })).toContain('tls=true');
    expect(requireMongoUri({ ...prod, MONGODB_URI: 'mongodb+srv://h/db' })).toContain('srv');
  });
});
