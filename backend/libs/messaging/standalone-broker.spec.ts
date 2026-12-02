import { BrokerConfigError } from './kafka-config.js';
import { InMemoryEventBus } from './in-memory-event-bus.js';
import { MessagingModule } from './messaging.module.js';
import { requireSeparateProcessBroker } from './standalone-broker.js';

const kafka = {
  BROKER_PROVIDER: 'kafka',
  BROKER_BROKERS: '127.0.0.1:9092',
  BROKER_GROUP_ID: 'activity-service',
  BROKER_SECURITY_PROTOCOL: 'plaintext',
  BROKER_SELF_PRODUCER: 'activity-service',
};

describe('the bus rule of separate processes (plan T8)', () => {
  it('accepts kafka whose self producer is the service itself', () => {
    expect(requireSeparateProcessBroker(kafka, 'activity-service')).toMatchObject({
      provider: 'kafka',
      groupId: 'activity-service',
      self: 'activity-service',
    });
  });

  it('refuses the in-memory bus, explicit or by default, with a clear message', () => {
    for (const env of [{}, { BROKER_PROVIDER: 'memory' }, { BROKER_PROVIDER: '' }]) {
      expect(() => requireSeparateProcessBroker(env, 'activity-service')).toThrow(/BROKER_PROVIDER must be "kafka"/);
    }
    expect(() => requireSeparateProcessBroker({}, 'activity-service')).toThrow(BrokerConfigError);
  });

  it("refuses another service's producer identity", () => {
    expect(() => requireSeparateProcessBroker(kafka, 'verification-service')).toThrow(/BROKER_SELF_PRODUCER must be/);
  });

  it('still fails closed on insecure kafka settings in production', () => {
    expect(() => requireSeparateProcessBroker({ ...kafka, NODE_ENV: 'production' }, 'activity-service')).toThrow(/ssl/);
  });
});

describe('MessagingModule.forRoot', () => {
  it('builds the kafka bus provider for a valid config without connecting', () => {
    const m = MessagingModule.forRoot(kafka, { service: 'activity-service' });
    expect(m.providers).toHaveLength(1);
  });

  it('rejects the memory provider unless a bus is injected by code (tests only)', () => {
    expect(() => MessagingModule.forRoot({ BROKER_PROVIDER: 'memory' }, { service: 'activity-service' })).toThrow(
      /kafka/,
    );
    const bus = new InMemoryEventBus();
    expect(
      MessagingModule.forRoot({ NODE_ENV: 'development' }, { service: 'activity-service', eventBus: bus }),
    ).toMatchObject({
      providers: [{ useValue: bus }],
    });
  });

  it('refuses an injected bus in production, so the test path cannot be enabled there', () => {
    expect(() =>
      MessagingModule.forRoot(
        { NODE_ENV: 'production' },
        { service: 'activity-service', eventBus: new InMemoryEventBus() },
      ),
    ).toThrow(/test-only/);
    expect(() =>
      MessagingModule.forRoot(
        { NODE_ENV: ' Production ' },
        { service: 'verification-service', eventBus: new InMemoryEventBus() },
      ),
    ).toThrow(/test-only/);
  });
});
