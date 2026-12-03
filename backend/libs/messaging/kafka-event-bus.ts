import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import {
  dlqTopic,
  EVENT_TYPES,
  TOPICS,
  topicFor,
  validateEnvelope,
  type EventEnvelope,
  type EventType,
} from '../contracts/index.js';
import { EventBus, type EventHandler } from './event-bus.js';
import type {
  KafkaAdminPort,
  KafkaClientFactory,
  KafkaClientPort,
  KafkaConsumerPort,
  KafkaMessageIn,
  KafkaProducerPort,
} from './kafka-client.js';
import type { KafkaBusConfig } from './kafka-config.js';

type AnyHandler = (envelope: EventEnvelope) => unknown;
const TYPE_OF_TOPIC = new Map<string, EventType>(EVENT_TYPES.map((t) => [TOPICS[t], t]));
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Exponential backoff for attempt n (1-based), capped: initial, 2x, 4x ... up to max. */
export const backoffMs = (attempt: number, initialMs: number, maxMs: number): number =>
  Math.min(maxMs, initialMs * 2 ** Math.max(0, attempt - 1));

/**
 * Kafka adapter of the EventBus port (plan sections 2 and 4; NFR-023). Delivery is at-least-once:
 *  - publish: validates the envelope, sends it keyed by `activityId` to its topic and resolves on the broker's ack;
 *  - consume: one consumer group per service; the offset is stored (so committed) only after every handler
 *    succeeded. A failing handler is retried with exponential backoff up to `retry.maxAttempts`; then the raw
 *    message is written to `<topic>.dlq` and the offset advances. An invalid envelope is never delivered and goes
 *    straight to the DLQ (retrying cannot fix it). If the DLQ write fails the error propagates, the offset is
 *    not advanced and the broker redelivers.
 * Handlers must be idempotent (activityId is the key, FR-015, FR-028, FR-046): duplicates are delivered as-is.
 * Logs carry eventId, topic and error class only, never payloads or credentials.
 */
@Injectable()
export class KafkaEventBus extends EventBus implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(KafkaEventBus.name);
  private readonly handlers = new Map<EventType, Set<AnyHandler>>();
  private client: KafkaClientPort | null = null;
  private producer: KafkaProducerPort | null = null;
  private consumer: KafkaConsumerPort | null = null;
  private starting: Promise<void> | null = null;
  private consuming = false;
  private closed = false;

  constructor(
    private readonly config: KafkaBusConfig,
    private readonly createClient: KafkaClientFactory,
    private readonly wait: (ms: number) => Promise<void> = sleep,
  ) {
    super();
  }

  /** Creates topics (if configured) and connects the producer; fails the boot when the broker is unusable. */
  async onModuleInit(): Promise<void> {
    await this.ensureProducer();
  }

  /** Starts consuming after every module registered its subscriptions. */
  async onApplicationBootstrap(): Promise<void> {
    await this.startConsumer();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.close();
  }

  async publish<K extends EventType>(envelope: EventEnvelope<K>): Promise<void> {
    const checked = validateEnvelope(envelope);
    if (!checked.ok) throw new Error(`Invalid event envelope: ${checked.errors.join('; ')}`);
    if (envelope.producer !== this.config.self) throw new Error('Refusing to publish as another producer');
    if (this.closed) throw new Error('Kafka event bus is closed');
    const producer = await this.ensureProducer();
    await producer.send({
      topic: topicFor(envelope.type),
      messages: [{ key: envelope.activityId, value: Buffer.from(JSON.stringify(envelope), 'utf8') }],
    });
  }

  /** Subscribe before the application bootstraps; a new event type afterwards cannot join the running consumer. */
  subscribe<K extends EventType>(type: K, handler: EventHandler<K>): () => void {
    if (this.consuming && !this.handlers.has(type)) {
      throw new Error(`Cannot subscribe to ${type} after the Kafka consumer started`);
    }
    const set = this.handlers.get(type) ?? new Set<AnyHandler>();
    set.add(handler as AnyHandler);
    this.handlers.set(type, set);
    return () => {
      set.delete(handler as AnyHandler);
    };
  }

  /** Stops consuming (finishing the message in flight), flushes the producer and disconnects. Safe to repeat. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true; // makes in-flight retries give up (the message is redelivered after restart)
    await this.starting?.catch(() => undefined);
    const consumer = this.consumer;
    this.consumer = null;
    this.consuming = false;
    // Leave the group first, then flush: an in-flight dead-letter write still has a producer.
    if (consumer) await this.quietly(() => consumer.disconnect());
    const producer = this.producer;
    this.producer = null;
    if (producer) await this.quietly(() => producer.flush().then(() => producer.disconnect()));
  }

  private async quietly(fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      this.logger.warn(`Kafka shutdown step failed: ${errorName(err)}`);
    }
  }

  private ensureProducer(): Promise<KafkaProducerPort> {
    if (this.closed && !this.starting) return Promise.reject(new Error('Kafka event bus is closed'));
    this.starting ??= this.connect().catch((err: unknown) => {
      this.starting = null; // a later publish may retry; the boot hook still fails once
      throw err;
    });
    return this.starting.then(() => {
      if (!this.producer) throw new Error('Kafka event bus is closed');
      return this.producer;
    });
  }

  private async connect(): Promise<void> {
    const client = await this.createClient(this.config);
    this.client = client;
    if (this.config.createTopics) await this.bootstrapTopics(client.admin());
    const producer = client.producer();
    await producer.connect();
    this.producer = producer;
  }

  /** Every contract topic and its `.dlq` twin, with the configured partitions and replication; existing ones stay. */
  private async bootstrapTopics(admin: KafkaAdminPort): Promise<void> {
    await admin.connect();
    try {
      const names = Object.values(TOPICS).flatMap((t) => [t, dlqTopic(t)]);
      await admin.createTopics(
        names.map((topic) => ({
          topic,
          numPartitions: this.config.partitions,
          replicationFactor: this.config.replicationFactor,
        })),
      );
    } finally {
      await admin.disconnect().catch(() => undefined);
    }
  }

  private async startConsumer(): Promise<void> {
    const types = [...this.handlers.keys()];
    if (types.length === 0 || this.consuming || this.closed) return;
    await this.ensureProducer(); // the DLQ writer
    const consumer = this.client!.consumer();
    this.consumer = consumer;
    this.consuming = true;
    await consumer.connect();
    await consumer.subscribe(types.map((t) => topicFor(t)));
    await consumer.run((m) => this.onMessage(m));
  }

  /** Resolves when the message is fully handled (or dead-lettered); rejection means "redeliver". */
  private async onMessage(m: KafkaMessageIn): Promise<void> {
    const checked = this.decode(m);
    if (!checked.ok) {
      this.logger.error(`Invalid event on ${m.topic} (eventId=${checked.eventId}): ${checked.reason}`);
      await this.deadLetter(m, checked.eventId, 'invalid-envelope', 0);
      return;
    }
    const envelope = checked.envelope;
    const handlers = [...(this.handlers.get(envelope.type) ?? [])];
    const { maxAttempts, initialMs, maxMs } = this.config.retry;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const results = await Promise.allSettled(
        handlers.map((h) => this.withTimeout(Promise.resolve().then(() => h(envelope)))),
      );
      const failed = results.filter((r) => r.status === 'rejected');
      if (failed.length === 0) return;
      const reason = failed.map((r) => errorName((r as PromiseRejectedResult).reason)).join(',');
      this.logger.warn(
        `Handler failed for ${envelope.type} (eventId=${safeId(envelope.eventId)}, attempt ${attempt}/${maxAttempts}): ${reason}`,
      );
      if (attempt < maxAttempts) await this.wait(backoffMs(attempt, initialMs, maxMs));
      if (this.closed) throw new Error('Kafka event bus is shutting down');
    }
    await this.deadLetter(m, safeId(envelope.eventId), 'handler-failed', maxAttempts);
  }

  /** A handler that does not settle in time counts as failed (retry, then the DLQ); it cannot stall the partition. */
  private withTimeout(work: Promise<unknown>): Promise<unknown> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Handler timed out')), this.config.handlerTimeoutMs);
    });
    return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
  }

  private decode(
    m: KafkaMessageIn,
  ): { ok: true; envelope: EventEnvelope } | { ok: false; eventId: string; reason: string } {
    let parsed: unknown;
    try {
      parsed = JSON.parse(m.value?.toString('utf8') ?? '');
    } catch {
      return { ok: false, eventId: 'unknown', reason: 'value is not JSON' };
    }
    const id = (parsed as { eventId?: unknown } | null)?.eventId;
    const eventId = safeId(id);
    const checked = validateEnvelope(parsed);
    if (!checked.ok) return { ok: false, eventId, reason: checked.errors.join('; ') };
    const e = checked.envelope;
    if (TYPE_OF_TOPIC.get(m.topic) !== e.type) return { ok: false, eventId, reason: 'type does not match the topic' };
    if (m.key?.toString('utf8') !== e.activityId)
      return { ok: false, eventId, reason: 'key does not match activityId' };
    return { ok: true, envelope: e };
  }

  /** Copies the raw message to `<topic>.dlq` with the reason; throws (so the offset stays) if that fails. */
  private async deadLetter(m: KafkaMessageIn, eventId: string, reason: string, attempts: number): Promise<void> {
    const producer = await this.ensureProducer();
    try {
      await producer.send({
        topic: dlqTopic(m.topic),
        messages: [
          {
            key: m.key?.toString('utf8') ?? 'unknown',
            value: m.value ?? Buffer.alloc(0),
            headers: {
              reason,
              attempts: String(attempts),
              'source-partition': String(m.partition),
              'source-offset': m.offset,
            },
          },
        ],
      });
    } catch (err) {
      this.logger.error(
        `Dead-letter write failed (eventId=${eventId}): ${errorName(err)}; the message will be redelivered`,
      );
      await this.wait(this.config.retry.maxMs); // avoid a hot redelivery loop
      throw err;
    }
    this.logger.error(`Dead-lettered ${reason} (eventId=${eventId}, topic=${dlqTopic(m.topic)})`);
  }
}

/** Error class name only: messages may carry hostnames, paths or payload fragments. */
function errorName(err: unknown): string {
  return err instanceof Error ? err.name : 'error';
}

/** Log-safe eventId: contract-shaped ids only, anything else (control characters, long text) becomes `invalid`. */
function safeId(id: unknown): string {
  return typeof id === 'string' && /^[A-Za-z0-9:._-]{1,200}$/.test(id) ? id : 'invalid';
}
