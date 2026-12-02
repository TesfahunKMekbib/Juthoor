import { BrokerConfigError, parseBrokerConfig, type KafkaBusConfig } from './kafka-config.js';

const reader = (path: string) => {
  if (path === '/certs/ca.pem') return Buffer.from('CA');
  if (path === '/certs/empty.pem') return Buffer.alloc(0);
  throw Object.assign(new Error('ENOENT /secret/path'), { code: 'ENOENT' });
};
const base = {
  BROKER_PROVIDER: 'kafka',
  BROKER_BROKERS: 'kafka:9093',
  BROKER_GROUP_ID: 'activity-service',
  BROKER_SELF_PRODUCER: 'activity-service',
};
const secure = {
  ...base,
  BROKER_SECURITY_PROTOCOL: 'sasl_ssl',
  BROKER_SASL_MECHANISM: 'SCRAM-SHA-512',
  BROKER_SASL_USERNAME: 'activity',
  BROKER_SASL_PASSWORD: 'p4ss-never-logged',
  BROKER_SSL_CA_FILE: '/certs/ca.pem',
};
const parse = (env: Record<string, string>) => parseBrokerConfig(env, reader);
const code = (env: Record<string, string>): string | undefined => {
  try {
    parse(env);
  } catch (e) {
    expect(e).toBeInstanceOf(BrokerConfigError);
    expect((e as Error).message).not.toContain('p4ss-never-logged');
    expect((e as Error).message).not.toContain('/certs');
    expect((e as Error).message).not.toContain('/secret');
    return (e as BrokerConfigError).code;
  }
  return undefined;
};

describe('parseBrokerConfig (NFR-005, NFR-023, NFR-033)', () => {
  it('defaults to the in-memory provider and needs nothing else', () => {
    expect(parse({})).toEqual({ provider: 'memory' });
    expect(parse({ BROKER_PROVIDER: ' MEMORY ' })).toEqual({ provider: 'memory' });
  });

  it('rejects an unknown provider', () => {
    expect(code({ BROKER_PROVIDER: 'rabbit' })).toBe('broker.invalidValue');
  });

  it('parses a secure kafka config with defaults', () => {
    const c = parse(secure) as KafkaBusConfig;
    expect(c).toMatchObject({
      provider: 'kafka',
      brokers: ['kafka:9093'],
      clientId: 'activity-service',
      groupId: 'activity-service',
      securityProtocol: 'sasl_ssl',
      sslCaFile: '/certs/ca.pem',
      sasl: { mechanism: 'scram-sha-512', username: 'activity', password: 'p4ss-never-logged' },
      createTopics: true,
      self: 'activity-service',
      handlerTimeoutMs: 30_000,
      pollIntervalMs: 300_000,
      partitions: 3,
      replicationFactor: 1,
      retry: { maxAttempts: 5, initialMs: 200, maxMs: 10_000 },
    });
  });

  it('reads every optional setting', () => {
    const c = parse({
      ...secure,
      BROKER_BROKERS: 'a:1, b.example:9093',
      BROKER_CLIENT_ID: 'svc-1',
      BROKER_CREATE_TOPICS: 'false',
      BROKER_TOPIC_PARTITIONS: '6',
      BROKER_TOPIC_REPLICATION: '1',
      BROKER_RETRY_MAX_ATTEMPTS: '3',
      BROKER_RETRY_INITIAL_MS: '10',
      BROKER_RETRY_MAX_MS: '50',
    }) as KafkaBusConfig;
    expect(c.brokers).toEqual(['a:1', 'b.example:9093']);
    expect(c).toMatchObject({ clientId: 'svc-1', createTopics: false, partitions: 6 });
    expect(c.retry).toEqual({ maxAttempts: 3, initialMs: 10, maxMs: 50 });
  });

  it('requires the group id, a valid broker list and an explicit protocol', () => {
    expect(code({ ...secure, BROKER_GROUP_ID: '' })).toBe('broker.invalidValue');
    expect(code({ ...secure, BROKER_BROKERS: '' })).toBe('broker.invalidValue');
    expect(code({ ...secure, BROKER_BROKERS: 'kafka' })).toBe('broker.invalidValue');
    expect(code({ ...secure, BROKER_BROKERS: 'kafka:70000' })).toBe('broker.invalidValue');
    expect(code({ ...secure, BROKER_SECURITY_PROTOCOL: '' })).toBe('broker.invalidValue');
    expect(code({ ...secure, BROKER_SECURITY_PROTOCOL: 'tls' })).toBe('broker.invalidValue');
    expect(code({ ...secure, BROKER_CLIENT_ID: 'bad id!' })).toBe('broker.invalidValue');
  });

  it('refuses plaintext in production and when TLS_REQUIRED=true (same rule as libs/common/tls)', () => {
    for (const protocol of ['plaintext', 'sasl_plaintext']) {
      const env = {
        ...base,
        BROKER_SECURITY_PROTOCOL: protocol,
        BROKER_SASL_MECHANISM: 'scram-sha-256',
        BROKER_SASL_USERNAME: 'u',
        BROKER_SASL_PASSWORD: 'p',
      };
      const plain = protocol === 'plaintext' ? { ...base, BROKER_SECURITY_PROTOCOL: protocol } : env;
      expect(code({ ...plain, NODE_ENV: 'production' })).toBe('broker.tlsRequired');
      expect(code({ ...plain, NODE_ENV: ' Production ' })).toBe('broker.tlsRequired');
      expect(code({ ...plain, TLS_REQUIRED: 'true' })).toBe('broker.tlsRequired');
      expect(code(plain)).toBeUndefined();
    }
    expect(code({ ...secure, NODE_ENV: 'production' })).toBeUndefined();
    expect(code({ ...base, BROKER_SECURITY_PROTOCOL: 'ssl', NODE_ENV: 'production' })).toBeUndefined();
    expect(code({ ...secure, TLS_REQUIRED: 'maybe' })).toBe('broker.invalidValue');
  });

  it('requires complete SASL settings with a sasl protocol and rejects them otherwise', () => {
    expect(code({ ...secure, BROKER_SASL_USERNAME: '' })).toBe('broker.saslIncomplete');
    expect(code({ ...secure, BROKER_SASL_PASSWORD: '' })).toBe('broker.saslIncomplete');
    expect(code({ ...secure, BROKER_SASL_MECHANISM: '' })).toBe('broker.saslIncomplete');
    expect(code({ ...secure, BROKER_SASL_MECHANISM: 'gssapi' })).toBe('broker.invalidValue');
    expect(code({ ...base, BROKER_SECURITY_PROTOCOL: 'ssl', BROKER_SASL_USERNAME: 'u' })).toBe('broker.saslUnexpected');
  });

  it('allows SASL PLAIN only over TLS', () => {
    const plain = { ...secure, BROKER_SASL_MECHANISM: 'PLAIN' };
    expect(code(plain)).toBeUndefined();
    expect(code({ ...plain, BROKER_SECURITY_PROTOCOL: 'sasl_plaintext' })).toBe('broker.tlsRequired');
  });

  it('checks the CA file without echoing its path', () => {
    expect(code({ ...secure, BROKER_SSL_CA_FILE: '/secret/missing.pem' })).toBe('broker.caUnreadable');
    expect(code({ ...secure, BROKER_SSL_CA_FILE: '/certs/empty.pem' })).toBe('broker.caUnreadable');
    expect(code({ ...base, BROKER_SECURITY_PROTOCOL: 'plaintext', BROKER_SSL_CA_FILE: '/certs/ca.pem' })).toBe(
      'broker.invalidValue',
    );
    expect((parse({ ...secure, BROKER_SSL_CA_FILE: '' }) as KafkaBusConfig).sslCaFile).toBeNull();
  });

  it('requires a known self producer (spoofing guard)', () => {
    expect(code({ ...secure, BROKER_SELF_PRODUCER: '' })).toBe('broker.invalidValue');
    expect(code({ ...secure, BROKER_SELF_PRODUCER: 'rewards-service' })).toBe('broker.invalidValue');
    expect((parse({ ...secure, BROKER_SELF_PRODUCER: 'verification-service' }) as KafkaBusConfig).self).toBe(
      'verification-service',
    );
  });

  it('rejects a retry budget that could outlast the poll interval (rebalance mid-handler)', () => {
    // 5 attempts x 30 s + 4 x 10 s = 190 s (default) is fine against 300 s
    expect(code({ ...secure, BROKER_MAX_POLL_INTERVAL_MS: '190000' })).toBe('broker.invalidValue');
    expect(code({ ...secure, BROKER_MAX_POLL_INTERVAL_MS: '191000' })).toBeUndefined();
    expect(code({ ...secure, BROKER_HANDLER_TIMEOUT_MS: '100000' })).toBe('broker.invalidValue');
    expect(code({ ...secure, BROKER_HANDLER_TIMEOUT_MS: '50' })).toBe('broker.invalidValue');
    const c = parse({
      ...secure,
      BROKER_HANDLER_TIMEOUT_MS: '1000',
      BROKER_MAX_POLL_INTERVAL_MS: '60000',
    }) as KafkaBusConfig;
    expect(c).toMatchObject({ handlerTimeoutMs: 1000, pollIntervalMs: 60_000 });
  });

  it('does not create topics by default in production, but honours an explicit setting', () => {
    const ssl = { ...base, BROKER_SECURITY_PROTOCOL: 'ssl' };
    expect((parse({ ...ssl, NODE_ENV: 'production' }) as KafkaBusConfig).createTopics).toBe(false);
    expect(
      (parse({ ...ssl, NODE_ENV: 'production', BROKER_CREATE_TOPICS: 'true' }) as KafkaBusConfig).createTopics,
    ).toBe(true);
    expect((parse(ssl) as KafkaBusConfig).createTopics).toBe(true);
  });

  it('validates numeric and boolean settings', () => {
    expect(code({ ...secure, BROKER_TOPIC_PARTITIONS: '0' })).toBe('broker.invalidValue');
    expect(code({ ...secure, BROKER_TOPIC_REPLICATION: 'x' })).toBe('broker.invalidValue');
    expect(code({ ...secure, BROKER_RETRY_MAX_ATTEMPTS: '1.5' })).toBe('broker.invalidValue');
    expect(code({ ...secure, BROKER_RETRY_INITIAL_MS: '500', BROKER_RETRY_MAX_MS: '100' })).toBe('broker.invalidValue');
    expect(code({ ...secure, BROKER_CREATE_TOPICS: 'yes' })).toBe('broker.invalidValue');
  });
});
