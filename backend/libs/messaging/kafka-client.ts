import { Logger } from '@nestjs/common';
import type { KafkaBusConfig } from './kafka-config.js';

/**
 * The few client calls the Kafka adapter needs, so the adapter can be unit-tested with a fake and the vendor SDK
 * stays in one file (NFR-023; plan section 12 condition 3). `createConfluentKafkaClient` is the only code that
 * touches `@confluentinc/kafka-javascript`, and it is loaded lazily so the memory provider never needs the
 * native binding.
 */
export interface KafkaMessageIn {
  topic: string;
  partition: number;
  offset: string;
  key: Buffer | null;
  value: Buffer | null;
}

export interface KafkaProducerPort {
  connect(): Promise<void>;
  send(record: {
    topic: string;
    messages: { key: string; value: Buffer; headers?: Record<string, string> }[];
  }): Promise<unknown>;
  flush(): Promise<void>;
  disconnect(): Promise<void>;
}

export interface KafkaConsumerPort {
  connect(): Promise<void>;
  subscribe(topics: string[]): Promise<void>;
  /** The offset is stored (and later committed) only when `eachMessage` resolves; a rejection redelivers. */
  run(eachMessage: (message: KafkaMessageIn) => Promise<void>): Promise<void>;
  /** Leaves the group and stops consuming. (The SDK's own `stop()` is not implemented in 1.11.0, so it is not used.) */
  disconnect(): Promise<void>;
}

export interface KafkaAdminPort {
  connect(): Promise<void>;
  /** Creates the topic when missing; an existing topic is not an error. */
  createTopics(topics: { topic: string; numPartitions: number; replicationFactor: number }[]): Promise<void>;
  disconnect(): Promise<void>;
}

export interface KafkaClientPort {
  producer(): KafkaProducerPort;
  consumer(): KafkaConsumerPort;
  admin(): KafkaAdminPort;
}

export type KafkaClientFactory = (config: KafkaBusConfig) => Promise<KafkaClientPort>;

/* eslint-disable @typescript-eslint/no-explicit-any -- the vendor SDK is loaded dynamically and untyped here */
export const createConfluentKafkaClient: KafkaClientFactory = async (config) => {
  let sdk: any;
  try {
    sdk = await import('@confluentinc/kafka-javascript');
  } catch {
    // Never echo the loader error: it can contain filesystem paths.
    throw new Error('Kafka client unavailable: run "npm run build:native" after npm ci.');
  }
  const { KafkaJS } = (sdk.KafkaJS ? sdk : sdk.default) as { KafkaJS: any };

  // librdkafka log lines go to the Nest logger at warn/error only (they never contain credentials).
  const nest = new Logger('KafkaClient');
  const log = (level: 'warn' | 'error') => (message: string) => nest[level](String(message).slice(0, 300));
  const logger: any = {
    info: () => undefined,
    debug: () => undefined,
    warn: log('warn'),
    error: log('error'),
    namespace: () => logger,
    setLogLevel: () => undefined,
  };
  const tls = config.securityProtocol === 'ssl' || config.securityProtocol === 'sasl_ssl';
  const kafka = new KafkaJS.Kafka({
    kafkaJS: {
      brokers: [...config.brokers],
      clientId: config.clientId,
      ssl: tls,
      ...(config.sasl ? { sasl: { ...config.sasl } } : {}),
      logLevel: KafkaJS.logLevel.WARN,
      logger,
    },
    ...(config.sslCaFile ? { 'ssl.ca.location': config.sslCaFile } : {}),
    // Server identity is always verified against the certificate's host name.
    ...(tls ? { 'enable.ssl.certificate.verification': true, 'ssl.endpoint.identification.algorithm': 'https' } : {}),
    'allow.auto.create.topics': false,
  });

  return {
    producer() {
      const p = kafka.producer({ kafkaJS: { acks: -1, idempotent: true } });
      return {
        connect: () => p.connect(),
        send: (record) => p.send(record),
        flush: () => p.flush({ timeout: 10_000 }),
        disconnect: () => p.disconnect(),
      };
    },
    consumer() {
      const c = kafka.consumer({
        kafkaJS: {
          groupId: config.groupId,
          fromBeginning: true,
          autoCommit: true,
          autoCommitInterval: 1000,
          rebalanceTimeout: config.pollIntervalMs,
        },
      });
      return {
        connect: () => c.connect(),
        subscribe: (topics) => c.subscribe({ topics }),
        run: (eachMessage) =>
          c.run({
            eachMessage: ({ topic, partition, message }: any) =>
              eachMessage({
                topic,
                partition,
                offset: String(message.offset),
                key: message.key ?? null,
                value: message.value ?? null,
              }),
          }),
        disconnect: () => c.disconnect(),
      };
    },
    admin() {
      const a = kafka.admin();
      return {
        connect: () => a.connect(),
        createTopics: async (topics) => {
          await a.createTopics({ topics });
        },
        disconnect: () => a.disconnect(),
      };
    },
  };
};
