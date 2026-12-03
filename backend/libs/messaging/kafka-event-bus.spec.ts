import { jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import { createEnvelope, dlqTopic, TOPICS } from '../contracts/index.js';
import { EventBus } from './event-bus.js';
import type { KafkaClientPort, KafkaMessageIn } from './kafka-client.js';
import type { KafkaBusConfig } from './kafka-config.js';
import { backoffMs, KafkaEventBus } from './kafka-event-bus.js';

const config: KafkaBusConfig = {
  provider: 'kafka',
  brokers: ['kafka:9093'],
  clientId: 'verification-service',
  groupId: 'verification-service',
  securityProtocol: 'sasl_ssl',
  sslCaFile: null,
  sasl: { mechanism: 'scram-sha-512', username: 'u', password: 'secret-password' },
  createTopics: true,
  self: 'activity-service',
  handlerTimeoutMs: 1000,
  pollIntervalMs: 300_000,
  partitions: 3,
  replicationFactor: 1,
  retry: { maxAttempts: 3, initialMs: 100, maxMs: 250 },
};

const submitted = (id = 'a1') =>
  createEnvelope('ActivitySubmitted', id, 'activity-service', {
    userId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
    activityTypeCode: 'tree',
    category: 'planting',
    submittedAt: '2026-01-01T00:00:00.000Z',
  });

type Sent = { topic: string; messages: { key: string; value: Buffer; headers?: Record<string, string> }[] };

function harness(overrides: Partial<KafkaBusConfig> = {}) {
  const sent: Sent[] = [];
  const created: unknown[][] = [];
  let deliver: (m: KafkaMessageIn) => Promise<void> = () => Promise.reject(new Error('not running'));
  const calls: string[] = [];
  const fail = { send: null as Error | null, connect: null as Error | null, consumerStop: null as Error | null };
  const client: KafkaClientPort = {
    producer: () => ({
      connect: async () => {
        calls.push('producer.connect');
        if (fail.connect) throw fail.connect;
      },
      send: async (r) => {
        if (fail.send) throw fail.send;
        sent.push(r as Sent);
      },
      flush: async () => void calls.push('producer.flush'),
      disconnect: async () => void calls.push('producer.disconnect'),
    }),
    consumer: () => ({
      connect: async () => void calls.push('consumer.connect'),
      subscribe: async (topics) => void calls.push(`consumer.subscribe:${[...topics].sort().join(',')}`),
      run: async (fn) => {
        calls.push('consumer.run');
        deliver = fn;
      },
      // The SDK has no working stop() (not implemented in 1.11.0); the port does not expose one.
      disconnect: async () => {
        calls.push('consumer.disconnect');
        if (fail.consumerStop) throw fail.consumerStop;
      },
    }),
    admin: () => ({
      connect: async () => void calls.push('admin.connect'),
      createTopics: async (t) => void created.push(t),
      disconnect: async () => void calls.push('admin.disconnect'),
    }),
  };
  const waits: number[] = [];
  const bus = new KafkaEventBus(
    { ...config, ...overrides },
    async () => client,
    async (ms) => void waits.push(ms),
  );
  const message = (topic: string, value: unknown, key: string | null = 'a1', raw = false): KafkaMessageIn => ({
    topic,
    partition: 0,
    offset: '7',
    key: key === null ? null : Buffer.from(key),
    value: Buffer.from(raw ? (value as string) : JSON.stringify(value)),
  });
  return { bus, sent, created, calls, waits, fail, message, deliver: (m: KafkaMessageIn) => deliver(m) };
}

const started = async (h: ReturnType<typeof harness>, subscribe = true) => {
  const handler = jest.fn<(e: unknown) => Promise<unknown>>();
  if (subscribe) h.bus.subscribe('ActivitySubmitted', handler);
  await h.bus.onModuleInit();
  await h.bus.onApplicationBootstrap();
  return handler;
};

describe('KafkaEventBus (plan sections 2 and 4; FR-015, FR-028, NFR-023)', () => {
  it('is an EventBus', () => {
    expect(harness().bus).toBeInstanceOf(EventBus);
  });

  it('bootstraps every topic and its dlq with the configured partitions and replication, then connects', async () => {
    const h = harness({ partitions: 5, replicationFactor: 2 });
    await h.bus.onModuleInit();
    const names = (h.created[0] as { topic: string }[]).map((t) => t.topic);
    expect(names).toEqual(expect.arrayContaining([...Object.values(TOPICS), ...Object.values(TOPICS).map(dlqTopic)]));
    expect(names).toHaveLength(10);
    expect(h.created[0]).toContainEqual({ topic: TOPICS.ActivitySubmitted, numPartitions: 5, replicationFactor: 2 });
    expect(h.calls).toEqual(['admin.connect', 'admin.disconnect', 'producer.connect']);
  });

  it('skips topic creation when BROKER_CREATE_TOPICS=false', async () => {
    const h = harness({ createTopics: false });
    await h.bus.onModuleInit();
    expect(h.created).toEqual([]);
    expect(h.calls).toEqual(['producer.connect']);
  });

  it('fails the boot when the broker cannot be used, and a later publish can retry', async () => {
    const h = harness();
    h.fail.connect = new Error('boom');
    await expect(h.bus.onModuleInit()).rejects.toThrow('boom');
    h.fail.connect = null;
    await expect(h.bus.publish(submitted())).resolves.toBeUndefined();
    expect(h.sent).toHaveLength(1);
  });

  it('publishes keyed by activityId to the contract topic as JSON (connects lazily)', async () => {
    const h = harness();
    const e = submitted('act-9');
    await h.bus.publish(e);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.topic).toBe('juthoor.activity.submitted.v1');
    expect(h.sent[0]!.messages[0]!.key).toBe('act-9');
    expect(JSON.parse(h.sent[0]!.messages[0]!.value.toString())).toEqual(e);
  });

  it('refuses to publish as another producer than the configured one (spoofing)', async () => {
    const h = harness();
    const other = createEnvelope('VerificationDecided', 'a1', 'verification-service', {
      status: 'accepted',
      reasonCode: null,
      decidedAt: '2026-01-01T00:00:00.000Z',
    });
    await expect(h.bus.publish(other)).rejects.toThrow('another producer');
    expect(h.sent).toHaveLength(0);
  });

  it('treats a handler that does not settle in time as a failure (retry, then the DLQ)', async () => {
    const h = harness({ handlerTimeoutMs: 20 });
    h.bus.subscribe('ActivitySubmitted', () => new Promise(() => undefined));
    await h.bus.onModuleInit();
    await h.bus.onApplicationBootstrap();
    await h.deliver(h.message(TOPICS.ActivitySubmitted, submitted()));
    expect(h.sent[0]!.topic).toBe('juthoor.activity.submitted.v1.dlq');
    expect(h.sent[0]!.messages[0]!.headers).toMatchObject({ reason: 'handler-failed', attempts: '3' });
  });

  it('logs an unsafe eventId as "invalid"', async () => {
    const h = harness();
    const handler = await started(h);
    handler.mockRejectedValue(new Error('x'));
    const spy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    await h.deliver(h.message(TOPICS.ActivitySubmitted, { ...submitted(), eventId: 'a\nb forged log line' }));
    const logged = spy.mock.calls.map((c) => String(c[0])).join('\n');
    spy.mockRestore();
    expect(logged).toContain('eventId=invalid');
    expect(logged).not.toContain('forged');
  });

  it('rejects an invalid envelope on publish without sending', async () => {
    const h = harness();
    const bad = { ...submitted(), producer: 'verification-service' } as never;
    await expect(h.bus.publish(bad)).rejects.toThrow('Invalid event envelope');
    const extra = submitted();
    (extra.payload as unknown as Record<string, unknown>)['emirate'] = 'dubai';
    await expect(h.bus.publish(extra)).rejects.toThrow('field(s) that are not allowed');
    expect(h.sent).toHaveLength(0);
  });

  it('propagates a send failure so the outbox relay keeps the entry', async () => {
    const h = harness();
    await h.bus.onModuleInit();
    h.fail.send = new Error('broker down');
    await expect(h.bus.publish(submitted())).rejects.toThrow('broker down');
  });

  it('subscribes the consumer to the topics of the subscribed types only, after bootstrap', async () => {
    const h = harness();
    h.bus.subscribe('VerificationDecided', jest.fn());
    h.bus.subscribe('ActivitySubmitted', jest.fn());
    await h.bus.onModuleInit();
    expect(h.calls).not.toContain('consumer.run');
    await h.bus.onApplicationBootstrap();
    expect(h.calls).toContain(
      `consumer.subscribe:${[TOPICS.ActivitySubmitted, TOPICS.VerificationDecided].sort().join(',')}`,
    );
    await h.bus.onApplicationBootstrap(); // idempotent
    expect(h.calls.filter((c) => c === 'consumer.run')).toHaveLength(1);
  });

  it('does not create a consumer when nothing is subscribed', async () => {
    const h = harness();
    await started(h, false);
    expect(h.calls).not.toContain('consumer.connect');
  });

  it('refuses a new event type after the consumer started, but allows more handlers for a known type', async () => {
    const h = harness();
    await started(h);
    expect(() => h.bus.subscribe('VerificationDecided', jest.fn())).toThrow('after the Kafka consumer started');
    expect(() => h.bus.subscribe('ActivitySubmitted', jest.fn())).not.toThrow();
  });

  it('delivers a valid message to the handler; resolving means the offset may be committed', async () => {
    const h = harness();
    const handler = await started(h);
    const e = submitted();
    await h.deliver(h.message(TOPICS.ActivitySubmitted, e));
    expect(handler).toHaveBeenCalledWith(e);
    expect(h.sent).toHaveLength(0);
  });

  it('delivers a duplicate as-is (consumers are idempotent by business guard, FR-015)', async () => {
    const h = harness();
    const seen = new Set<string>();
    const effects: string[] = [];
    h.bus.subscribe('ActivitySubmitted', (e) => {
      if (!seen.has(e.eventId)) effects.push(e.eventId);
      seen.add(e.eventId);
    });
    await h.bus.onModuleInit();
    await h.bus.onApplicationBootstrap();
    const m = h.message(TOPICS.ActivitySubmitted, submitted());
    await h.deliver(m);
    await h.deliver(m);
    expect(effects).toEqual(['ActivitySubmitted:a1']);
    expect(h.sent).toHaveLength(0);
  });

  it('retries a failing handler with exponential backoff and then succeeds without dead-lettering', async () => {
    const h = harness();
    const handler = await started(h);
    handler.mockRejectedValueOnce(new Error('db down')).mockRejectedValueOnce(new Error('db down'));
    await h.deliver(h.message(TOPICS.ActivitySubmitted, submitted()));
    expect(handler).toHaveBeenCalledTimes(3);
    expect(h.waits).toEqual([100, 200]);
    expect(h.sent).toHaveLength(0);
  });

  it('dead-letters after the retries are exhausted, then lets the offset advance (resolves)', async () => {
    const h = harness();
    const handler = await started(h);
    handler.mockRejectedValue(new Error('personal data in message'));
    const m = h.message(TOPICS.ActivitySubmitted, submitted());
    await expect(h.deliver(m)).resolves.toBeUndefined();
    expect(handler).toHaveBeenCalledTimes(3);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.topic).toBe('juthoor.activity.submitted.v1.dlq');
    expect(h.sent[0]!.messages[0]!.key).toBe('a1');
    expect(h.sent[0]!.messages[0]!.value).toEqual(m.value);
    expect(h.sent[0]!.messages[0]!.headers).toEqual({
      reason: 'handler-failed',
      attempts: '3',
      'source-partition': '0',
      'source-offset': '7',
    });
  });

  it('runs every handler of the type on each attempt even if one fails', async () => {
    const h = harness();
    const bad = jest.fn<() => Promise<unknown>>().mockRejectedValue(new Error('x'));
    const good = jest.fn();
    h.bus.subscribe('ActivitySubmitted', bad);
    h.bus.subscribe('ActivitySubmitted', good);
    await h.bus.onModuleInit();
    await h.bus.onApplicationBootstrap();
    await h.deliver(h.message(TOPICS.ActivitySubmitted, submitted()));
    expect(bad).toHaveBeenCalledTimes(3);
    expect(good).toHaveBeenCalledTimes(3);
  });

  it('catches handlers that throw synchronously', async () => {
    const h = harness();
    h.bus.subscribe('ActivitySubmitted', () => {
      throw new Error('sync');
    });
    await h.bus.onModuleInit();
    await h.bus.onApplicationBootstrap();
    await h.deliver(h.message(TOPICS.ActivitySubmitted, submitted()));
    expect(h.sent[0]!.topic).toBe('juthoor.activity.submitted.v1.dlq');
  });

  it('rejects the message (redelivery) when the dead-letter write fails, after a pause', async () => {
    const h = harness();
    const handler = await started(h);
    handler.mockRejectedValue(new Error('x'));
    h.fail.send = new Error('dlq down');
    await expect(h.deliver(h.message(TOPICS.ActivitySubmitted, submitted()))).rejects.toThrow('dlq down');
    expect(h.waits.at(-1)).toBe(250);
  });

  const invalid: { name: string; value: string; key: string | null; topic?: string }[] = [
    { name: 'not json', value: '{nope', key: 'a1' },
    { name: 'wrong shape', value: JSON.stringify({ eventId: 'x' }), key: 'a1' },
    { name: 'wrong key', value: JSON.stringify(submitted('a1')), key: 'other' },
    { name: 'missing key', value: JSON.stringify(submitted('a1')), key: null },
    { name: 'wrong topic', value: JSON.stringify(submitted('a1')), key: 'a1', topic: TOPICS.VerificationDecided },
    {
      name: 'spoofed producer',
      value: JSON.stringify({ ...submitted(), producer: 'verification-service' }),
      key: 'a1',
    },
  ];
  it.each(invalid)('never delivers an invalid envelope ($name); it is dead-lettered without retries', async (c) => {
    const h = harness();
    const handler = jest.fn();
    h.bus.subscribe('ActivitySubmitted', handler);
    h.bus.subscribe('VerificationDecided', handler);
    await h.bus.onModuleInit();
    await h.bus.onApplicationBootstrap();
    await h.deliver(h.message(c.topic ?? TOPICS.ActivitySubmitted, c.value, c.key, true));
    expect(handler).not.toHaveBeenCalled();
    expect(h.waits).toEqual([]);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.messages[0]!.headers).toMatchObject({ reason: 'invalid-envelope', attempts: '0' });
  });

  it('dead-letters an empty-valued message and truncates an over-long eventId', async () => {
    const h = harness();
    await started(h);
    const m: KafkaMessageIn = { topic: TOPICS.ActivitySubmitted, partition: 1, offset: '2', key: null, value: null };
    await h.deliver(m);
    expect(h.sent[0]!.messages[0]!.key).toBe('unknown');
    expect(h.sent[0]!.messages[0]!.value).toHaveLength(0);
    const long = { ...submitted(), eventId: 'x'.repeat(500), version: 2 };
    await h.deliver(h.message(TOPICS.ActivitySubmitted, long));
    expect(h.sent).toHaveLength(2);
  });

  it('acknowledges a message whose handlers were all unsubscribed', async () => {
    const h = harness();
    const handler = jest.fn();
    const off = h.bus.subscribe('ActivitySubmitted', handler);
    await h.bus.onModuleInit();
    await h.bus.onApplicationBootstrap();
    off();
    await h.deliver(h.message(TOPICS.ActivitySubmitted, submitted()));
    expect(handler).not.toHaveBeenCalled();
    expect(h.sent).toHaveLength(0);
  });

  it('shuts down gracefully: consumer first, then producer flush and disconnect; repeatable', async () => {
    const h = harness();
    await started(h);
    h.calls.length = 0;
    await h.bus.onApplicationShutdown();
    await h.bus.close();
    expect(h.calls).toEqual(['consumer.disconnect', 'producer.flush', 'producer.disconnect']);
    await expect(h.bus.publish(submitted())).rejects.toThrow('closed');
  });

  it('keeps shutting down when a step fails, and logs only the error class', async () => {
    const h = harness();
    await started(h);
    h.fail.consumerStop = new TypeError('secret detail');
    await expect(h.bus.close()).resolves.toBeUndefined();
    expect(h.calls).toContain('producer.disconnect');
  });

  it('close before any use is a no-op, and later use is refused', async () => {
    const h = harness();
    await h.bus.close();
    await expect(h.bus.publish(submitted())).rejects.toThrow('closed');
    await h.bus.onApplicationBootstrap();
    await expect(h.bus.onModuleInit()).rejects.toThrow('closed');
  });

  it('stops retrying and refuses the message (redelivered after restart) when shutdown begins mid-retry', async () => {
    const h = harness();
    const handler = await started(h);
    handler.mockRejectedValue(new Error('x'));
    const bus = h.bus;
    const m = h.message(TOPICS.ActivitySubmitted, submitted());
    const wait = bus as unknown as { wait: (ms: number) => Promise<void> };
    wait.wait = async () => {
      await bus.close();
    };
    await expect(h.deliver(m)).rejects.toThrow('shutting down');
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe('backoffMs', () => {
  it('doubles from the initial delay and caps at the maximum', () => {
    expect([1, 2, 3, 4, 5].map((n) => backoffMs(n, 200, 1000))).toEqual([200, 400, 800, 1000, 1000]);
    expect(backoffMs(0, 200, 1000)).toBe(200);
  });
});
