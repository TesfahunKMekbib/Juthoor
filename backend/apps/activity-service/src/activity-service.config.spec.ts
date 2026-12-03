import { ServiceConfigError } from '../../../libs/common/config/service-env.js';
import { loadActivityServiceConfig } from './activity-service.config.js';

const KEY = 'ab'.repeat(32);
const SECRET_A = 'Zk3pQ8vLm2Xn9RtYb7Wc4HdJs6FgA1eU';
const SECRET_B = 'Qw7eRt5yUi3oPa1sDf9gHj2kLz4xCv6b';
const kafka = {
  BROKER_PROVIDER: 'kafka',
  BROKER_BROKERS: '127.0.0.1:9092',
  BROKER_GROUP_ID: 'activity-service',
  BROKER_SECURITY_PROTOCOL: 'plaintext',
  BROKER_SELF_PRODUCER: 'activity-service',
};
const dev = {
  NODE_ENV: 'development',
  PORT: '3001',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/juthoor_activity',
  LOCATION_ENCRYPTION_KEY: KEY,
  GATEWAY_SIGNING_KEY: SECRET_A,
  INTERNAL_SERVICE_KEY: SECRET_B,
  ...kafka,
};
const problems = (env: Record<string, string | undefined>, checkBroker = true): string[] => {
  try {
    loadActivityServiceConfig(env, { checkBroker });
  } catch (e) {
    expect(e).toBeInstanceOf(ServiceConfigError);
    return (e as ServiceConfigError).problems;
  }
  return [];
};

describe('activity-service configuration (plan sections 5 and 5.1)', () => {
  it('accepts a complete development configuration and serves plain HTTP outside production', () => {
    const c = loadActivityServiceConfig(dev, { checkBroker: true });
    expect(c.app.port).toBe(3001);
    expect(c.tls).toEqual({ mode: 'plain' });
  });

  it('requires every secret and setting, and lists all problems at once without echoing values', () => {
    const p = problems({ NODE_ENV: 'development', INTERNAL_SERVICE_KEY: 'short-secret-value' });
    const text = p.join(' | ');
    for (const name of [
      'LOCATION_ENCRYPTION_KEY',
      'MONGODB_URI',
      'GATEWAY_SIGNING_KEY',
      'INTERNAL_SERVICE_KEY',
      'BROKER_PROVIDER',
    ])
      expect(text).toContain(name);
    expect(text).not.toContain('short-secret-value');
    expect(p.length).toBeGreaterThanOrEqual(5);
  });

  it('has no fallback key: an unset INTERNAL_SERVICE_KEY or GATEWAY_SIGNING_KEY fails in every environment', () => {
    for (const nodeEnv of ['development', 'test', undefined]) {
      expect(problems({ ...dev, NODE_ENV: nodeEnv, INTERNAL_SERVICE_KEY: undefined }).join()).toContain(
        'INTERNAL_SERVICE_KEY is required',
      );
      expect(problems({ ...dev, NODE_ENV: nodeEnv, GATEWAY_SIGNING_KEY: undefined }).join()).toContain(
        'GATEWAY_SIGNING_KEY',
      );
    }
  });

  it('refuses the in-memory bus when started on its own (unset or explicit), but not when a test injects one', () => {
    expect(problems({ ...dev, BROKER_PROVIDER: undefined }).join()).toContain('BROKER_PROVIDER must be "kafka"');
    expect(problems({ ...dev, BROKER_PROVIDER: 'memory' }).join()).toContain('BROKER_PROVIDER must be "kafka"');
    expect(problems({ ...dev, BROKER_PROVIDER: 'memory' }, false)).toEqual([]);
  });

  it('refuses another producer identity', () => {
    expect(problems({ ...dev, BROKER_SELF_PRODUCER: 'verification-service' }).join()).toContain('BROKER_SELF_PRODUCER');
  });

  it('refuses plaintext in production: no TLS files, plaintext Mongo, plaintext broker', () => {
    const text = problems({ ...dev, NODE_ENV: 'production' }).join(' | ');
    expect(text).toContain('tls.requiredInProduction');
    expect(text).toContain('MONGODB_URI must enable TLS');
    expect(text).toContain('BROKER_SECURITY_PROTOCOL must be ssl or sasl_ssl');
  });

  it('refuses a partial TLS configuration (a cert without its key)', () => {
    expect(problems({ ...dev, TLS_CA_FILE: '/nowhere/ca.pem' }).join()).toContain('tls.partialConfig');
  });

  it('refuses the dev participant flag outside development (ADR-0010)', () => {
    expect(problems({ ...dev, NODE_ENV: 'test', JUTHOOR_DEV_PARTICIPANT: 'true' }).join()).toContain(
      'JUTHOOR_DEV_PARTICIPANT is set but NODE_ENV is not "development"',
    );
  });

  it('requires NODE_ENV to be development, test or production (M1)', () => {
    for (const nodeEnv of [undefined, 'prod', 'Production', 'staging'])
      expect(problems({ ...dev, NODE_ENV: nodeEnv }).join()).toContain('NODE_ENV must be one of');
    expect(problems({ ...dev, NODE_ENV: 'test' })).toEqual([]);
  });
});
