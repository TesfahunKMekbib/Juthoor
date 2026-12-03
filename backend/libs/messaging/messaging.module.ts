import { type DynamicModule, Global, Module } from '@nestjs/common';
import type { Producer } from '../contracts/index.js';
import { EventBus } from './event-bus.js';
import { createConfluentKafkaClient } from './kafka-client.js';
import { KafkaEventBus } from './kafka-event-bus.js';
import { requireSeparateProcessBroker } from './standalone-broker.js';

export interface MessagingOptions {
  /** The service this process runs; `BROKER_SELF_PRODUCER` must match it. */
  service: Producer;
  /**
   * TEST HARNESS ONLY: a shared in-memory bus so several services can run inside one Jest process. Refused when
   * NODE_ENV=production. Only code can pass it; the entry points (`main.ts`) never do and no env variable enables it.
   */
  eventBus?: EventBus;
}

/**
 * Provides the EventBus port (NFR-023). A running service always uses Kafka (`BROKER_PROVIDER=kafka`, validated here
 * so a bad or insecure config stops the boot, plan section 5.1); see `requireSeparateProcessBroker` for why.
 */
@Global()
@Module({})
export class MessagingModule {
  static forRoot(env: Readonly<Record<string, string | undefined>>, options: MessagingOptions): DynamicModule {
    const { service, eventBus } = options;
    if (eventBus) {
      if ((env['NODE_ENV'] ?? '').trim().toLowerCase() === 'production') {
        throw new Error('An injected event bus is a test-only path and is refused when NODE_ENV=production.');
      }
      return { module: MessagingModule, providers: [{ provide: EventBus, useValue: eventBus }], exports: [EventBus] };
    }
    const config = requireSeparateProcessBroker(env, service);
    return {
      module: MessagingModule,
      providers: [
        { provide: EventBus, useFactory: (): EventBus => new KafkaEventBus(config, createConfluentKafkaClient) },
      ],
      exports: [EventBus],
    };
  }
}
