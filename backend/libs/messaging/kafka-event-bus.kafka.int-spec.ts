import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { createEnvelope, dlqTopic, TOPICS } from '../contracts/index.js';
import { createConfluentKafkaClient, type KafkaClientPort } from './kafka-client.js';
import type { KafkaBusConfig } from './kafka-config.js';
import { KafkaEventBus } from './kafka-event-bus.js';

/**
 * Integration test of the Kafka adapter against a throwaway single-node KRaft broker (ADR-0013, T5).
 * Run with `npm run test:int`. Image pinned by digest (override: KAFKA_TEST_IMAGE); the container publishes its
 * port on 127.0.0.1 only, has a unique name and the label juthoor-test=t5, and is always removed.
 * Never pulls (`docker pull` the image once). With JUTHOOR_INT=1 (set by test:int) a missing Docker or image
 * FAILS; otherwise the suite is skipped. The broker is plaintext on loopback: TLS/SASL is covered by the config
 * unit tests and the compose stack (plan section 5.1).
 */
const IMAGE =
  process.env['KAFKA_TEST_IMAGE'] ??
  'apache/kafka@sha256:833b867a9585a141da455dc2b57431c65cbccb27f11c91f694444cca9f777e0f';
if (!/@sha256:[a-f0-9]{64}$/.test(IMAGE)) throw new Error('KAFKA_TEST_IMAGE must be pinned by digest (@sha256:...)');
const STRICT = process.env['JUTHOOR_INT'] === '1';

function docker(...args: string[]): string {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 }).trim();
}

function dockerReady(): boolean {
  try {
    docker('info', '--format', '{{.ServerVersion}}');
    docker('image', 'inspect', IMAGE);
    return true;
  } catch {
    if (STRICT) throw new Error(`JUTHOOR_INT=1: Docker or image ${IMAGE} is unavailable (docker pull it first)`);
    return false;
  }
}

/** A free loopback port; the broker must advertise the port the host reaches it on, so it is chosen up front. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function until<T>(what: string, fn: () => T | undefined, timeoutMs = 30_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = fn();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(100);
  }
}

const available = dockerReady();
if (!available) console.warn('Docker or the Kafka image is unavailable: skipping the Kafka integration test');
const maybe = available ? describe : describe.skip;

const submitted = (id: string) =>
  createEnvelope('ActivitySubmitted', id, 'activity-service', {
    userId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
    activityTypeCode: 'tree',
    category: 'planting',
    submittedAt: '2026-01-01T00:00:00.000Z',
  });
const deferred = (id: string) =>
  createEnvelope(
    'VerificationDeferred',
    id,
    'verification-service',
    { reasonCode: 'processing.retrying', attempt: 1 },
    { eventIdSuffix: 1 },
  );

maybe('KafkaEventBus against Kafka (KRaft, single node)', () => {
  const name = `juthoor-t5-kafka-${randomBytes(6).toString('hex')}`;
  const run = randomBytes(4).toString('hex');
  let config: KafkaBusConfig;
  const buses: KafkaEventBus[] = [];
  const dlq: { topic: string; key: string; value: string; headers: Record<string, string> }[] = [];
  let probe: KafkaClientPort;

  const newBus = (groupSuffix: string, self: KafkaBusConfig['self'] = 'activity-service') => {
    const bus = new KafkaEventBus(
      { ...config, self, groupId: `${run}-${groupSuffix}`, clientId: `${run}-${groupSuffix}` },
      createConfluentKafkaClient,
    );
    buses.push(bus);
    return bus;
  };
  const start = async (bus: KafkaEventBus) => {
    await bus.onModuleInit();
    await bus.onApplicationBootstrap();
  };

  beforeAll(async () => {
    const port = await freePort();
    docker(
      'run',
      '-d',
      '--rm',
      '--name',
      name,
      '--label',
      'juthoor-test=t5',
      '-p',
      `127.0.0.1:${port}:9092`,
      '-e',
      'KAFKA_NODE_ID=1',
      '-e',
      'KAFKA_PROCESS_ROLES=broker,controller',
      '-e',
      'KAFKA_LISTENERS=PLAINTEXT://:9092,CONTROLLER://:9093,LOCAL://:9094',
      '-e',
      `KAFKA_ADVERTISED_LISTENERS=PLAINTEXT://127.0.0.1:${port},LOCAL://localhost:9094`,
      '-e',
      'KAFKA_CONTROLLER_LISTENER_NAMES=CONTROLLER',
      '-e',
      'KAFKA_LISTENER_SECURITY_PROTOCOL_MAP=CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT,LOCAL:PLAINTEXT',
      '-e',
      'KAFKA_INTER_BROKER_LISTENER_NAME=LOCAL',
      '-e',
      'KAFKA_CONTROLLER_QUORUM_VOTERS=1@localhost:9093',
      '-e',
      'KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR=1',
      '-e',
      'KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR=1',
      '-e',
      'KAFKA_TRANSACTION_STATE_LOG_MIN_ISR=1',
      '-e',
      'KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS=0',
      '-e',
      'KAFKA_HEAP_OPTS=-Xmx512m -Xms256m',
      IMAGE,
    );
    config = {
      provider: 'kafka',
      brokers: [`127.0.0.1:${port}`],
      clientId: run,
      groupId: run,
      securityProtocol: 'plaintext',
      sslCaFile: null,
      sasl: null,
      createTopics: true,
      self: 'activity-service',
      handlerTimeoutMs: 5000,
      pollIntervalMs: 300_000,
      partitions: 3,
      replicationFactor: 1,
      retry: { maxAttempts: 3, initialMs: 50, maxMs: 200 },
    };
    let ready = false;
    for (let i = 0; i < 90 && !ready; i++) {
      try {
        docker('exec', name, '/opt/kafka/bin/kafka-topics.sh', '--bootstrap-server', 'localhost:9094', '--list');
        ready = true;
      } catch {
        await sleep(1000);
      }
    }
    if (!ready) throw new Error('Kafka did not become ready in time');

    // The first bus bootstraps the topics; a probe consumer (own group) collects everything dead-lettered.
    await newBus('boot').onModuleInit();
    probe = await createConfluentKafkaClient({ ...config, groupId: `${run}-probe` });
    const consumer = probe.consumer();
    await consumer.connect();
    await consumer.subscribe(Object.values(TOPICS).map(dlqTopic));
    await consumer.run(async (m) => {
      dlq.push({ topic: m.topic, key: m.key?.toString() ?? '', value: m.value?.toString() ?? '', headers: {} });
    });
    buses.push({ close: () => consumer.disconnect() } as unknown as KafkaEventBus);
  }, 240_000);

  afterAll(async () => {
    for (const b of buses) await b.close().catch(() => undefined);
    try {
      docker('rm', '-f', name);
    } catch {
      // already gone (--rm)
    }
  }, 120_000);

  it('bootstraps topics and the dlq twins with the configured partitions', () => {
    const out = docker(
      'exec',
      name,
      '/opt/kafka/bin/kafka-topics.sh',
      '--bootstrap-server',
      'localhost:9094',
      '--describe',
      '--topic',
      TOPICS.ActivitySubmitted,
    );
    expect(out).toContain('PartitionCount: 3');
    expect(
      docker('exec', name, '/opt/kafka/bin/kafka-topics.sh', '--bootstrap-server', 'localhost:9094', '--list'),
    ).toContain(dlqTopic(TOPICS.VerificationDecided));
  }, 60_000);

  it('publishes keyed by activityId and delivers to the handler (consumer group of the service)', async () => {
    const bus = newBus('pubsub');
    const seen: string[] = [];
    bus.subscribe('ActivitySubmitted', (e) => void seen.push(e.eventId));
    await start(bus);
    await bus.publish(submitted('act-pubsub'));
    await until('delivery', () => (seen.includes('ActivitySubmitted:act-pubsub') ? true : undefined));
    expect(dlq.filter((d) => d.key === 'act-pubsub')).toEqual([]);
  }, 90_000);

  it('delivers a duplicate publication twice; an idempotent consumer applies it once (FR-015)', async () => {
    const bus = newBus('dupes');
    const deliveries: string[] = [];
    const applied = new Set<string>();
    bus.subscribe('ActivitySubmitted', (e) => {
      deliveries.push(e.eventId);
      applied.add(e.eventId);
    });
    await start(bus);
    const e = submitted('act-dupe');
    await bus.publish(e);
    await bus.publish(e);
    await until('both deliveries', () => (deliveries.filter((d) => d === e.eventId).length === 2 ? true : undefined));
    expect([...applied].filter((id) => id === e.eventId)).toHaveLength(1);
  }, 90_000);

  it('retries a failing handler with backoff and then dead-letters; later messages still flow', async () => {
    const bus = newBus('retry', 'verification-service');
    let attempts = 0;
    const later: string[] = [];
    bus.subscribe('VerificationDeferred', (e) => {
      if (e.activityId === 'act-fail') {
        attempts++;
        throw new Error('handler boom');
      }
      later.push(e.activityId);
    });
    await start(bus);
    await bus.publish(deferred('act-fail'));
    await bus.publish(deferred('act-after'));
    await until('dead letter', () => dlq.find((d) => d.key === 'act-fail'));
    await until('later message', () => (later.includes('act-after') ? true : undefined));
    expect(attempts).toBe(3);
    const dead = dlq.find((d) => d.key === 'act-fail')!;
    expect(dead.topic).toBe(dlqTopic(TOPICS.VerificationDeferred));
    expect(JSON.parse(dead.value)).toMatchObject({ eventId: 'VerificationDeferred:act-fail:1' });
  }, 90_000);

  it('rejects an invalid envelope on publish and never delivers one that arrives on the topic', async () => {
    const bus = newBus('invalid');
    const handled: string[] = [];
    bus.subscribe('ActivitySubmitted', (e) => void handled.push(e.eventId));
    await start(bus);
    const bad = { ...submitted('act-bad'), producer: 'verification-service' } as never;
    await expect(bus.publish(bad)).rejects.toThrow('Invalid event envelope');

    // A producer that bypasses the adapter (untrusted input): garbage, then a spoofed producer, then a good event.
    const raw = probe.producer();
    await raw.connect();
    await raw.send({
      topic: TOPICS.ActivitySubmitted,
      messages: [{ key: 'act-garbage', value: Buffer.from('not json') }],
    });
    await raw.send({
      topic: TOPICS.ActivitySubmitted,
      messages: [
        {
          key: 'act-spoof',
          value: Buffer.from(JSON.stringify({ ...submitted('act-spoof'), producer: 'verification-service' })),
        },
      ],
    });
    await raw.send({
      topic: TOPICS.ActivitySubmitted,
      messages: [{ key: 'act-good', value: Buffer.from(JSON.stringify(submitted('act-good'))) }],
    });
    await raw.disconnect();
    await until('good event', () => (handled.includes('ActivitySubmitted:act-good') ? true : undefined));
    await until('dead letters', () =>
      dlq.some((d) => d.key === 'act-garbage') && dlq.some((d) => d.key === 'act-spoof') ? true : undefined,
    );
    // This group reads from the start, so earlier valid events show up too; the invalid ones must not.
    expect(handled).toContain('ActivitySubmitted:act-good');
    expect(handled.filter((id) => /garbage|spoof/.test(id))).toEqual([]);
    expect(handled).not.toContain('ActivitySubmitted:act-spoof');
  }, 90_000);

  it('shuts down gracefully and refuses further publishes', async () => {
    const bus = newBus('shutdown');
    bus.subscribe('ActivitySubmitted', () => undefined);
    await start(bus);
    await bus.onApplicationShutdown();
    await expect(bus.publish(submitted('act-late'))).rejects.toThrow('closed');
  }, 60_000);
});
