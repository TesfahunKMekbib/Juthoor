import { ServiceConfigError } from '../../../libs/common/config/service-env.js';
import { loadVerificationServiceConfig } from './verification-service.config.js';

const SECRET = 'Qw7eRt5yUi3oPa1sDf9gHj2kLz4xCv6b';
const dev = {
  NODE_ENV: 'development',
  PORT: '3002',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/juthoor_verification',
  INTERNAL_SERVICE_KEY: SECRET,
  ACTIVITY_SERVICE_URL: 'http://127.0.0.1:3001',
  AI_PROVIDER: 'mock',
  BROKER_PROVIDER: 'kafka',
  BROKER_BROKERS: '127.0.0.1:9092',
  BROKER_GROUP_ID: 'verification-service',
  BROKER_SECURITY_PROTOCOL: 'plaintext',
  BROKER_SELF_PRODUCER: 'verification-service',
};
const problems = (env: Record<string, string | undefined>, checkBroker = true): string[] => {
  try {
    loadVerificationServiceConfig(env, { checkBroker });
  } catch (e) {
    expect(e).toBeInstanceOf(ServiceConfigError);
    return (e as ServiceConfigError).problems;
  }
  return [];
};

describe('verification-service configuration (plan sections 5 and 5.1)', () => {
  it('accepts a complete development configuration', () => {
    expect(loadVerificationServiceConfig(dev, { checkBroker: true })).toEqual({ port: 3002, tls: { mode: 'plain' } });
  });

  it('needs no signing key or location key: it has no participant routes and never sees the emirate at rest', () => {
    expect(problems(dev)).toEqual([]);
  });

  it('requires the internal key and the activity-service URL in every environment (no loopback or generated fallback)', () => {
    for (const nodeEnv of ['development', 'test', undefined]) {
      const env = { ...dev, NODE_ENV: nodeEnv };
      expect(problems({ ...env, INTERNAL_SERVICE_KEY: undefined }).join()).toContain(
        'INTERNAL_SERVICE_KEY is required',
      );
      expect(problems({ ...env, ACTIVITY_SERVICE_URL: undefined }).join()).toContain(
        'ACTIVITY_SERVICE_URL is required',
      );
    }
  });

  it('refuses the in-memory bus when started on its own, and another producer identity', () => {
    expect(problems({ ...dev, BROKER_PROVIDER: undefined }).join()).toContain('BROKER_PROVIDER must be "kafka"');
    expect(problems({ ...dev, BROKER_PROVIDER: 'memory' }).join()).toContain('BROKER_PROVIDER must be "kafka"');
    expect(problems({ ...dev, BROKER_PROVIDER: 'memory' }, false)).toEqual([]);
    expect(problems({ ...dev, BROKER_SELF_PRODUCER: 'activity-service' }).join()).toContain('BROKER_SELF_PRODUCER');
  });

  it('refuses plaintext in production: TLS files, http activity URL, plaintext Mongo and broker', () => {
    const text = problems({ ...dev, NODE_ENV: 'production' }).join(' | ');
    for (const part of [
      'tls.requiredInProduction',
      'ACTIVITY_SERVICE_URL must use https in production',
      'MONGODB_URI must enable TLS',
      'BROKER_SECURITY_PROTOCOL must be ssl or sasl_ssl',
    ])
      expect(text).toContain(part);
  });

  it('keeps the real-provider guard (ADR-0012) and validates the port', () => {
    expect(problems({ ...dev, NODE_ENV: 'production', AI_PROVIDER: 'gemini' }).join()).toContain('AI_PROVIDER');
    expect(problems({ ...dev, PORT: 'abc' }).join()).toContain('PORT');
  });

  it('requires NODE_ENV to be development, test or production (M1)', () => {
    for (const nodeEnv of [undefined, 'prod', 'Production', 'staging'])
      expect(problems({ ...dev, NODE_ENV: nodeEnv }).join()).toContain('NODE_ENV must be one of');
    expect(problems({ ...dev, NODE_ENV: 'test' })).toEqual([]);
  });
});
