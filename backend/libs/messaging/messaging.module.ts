import { Global, Module } from '@nestjs/common';
import { EventBus } from './event-bus.js';
import { InMemoryEventBus } from './in-memory-event-bus.js';
import { createConfluentKafkaClient } from './kafka-client.js';
import { parseBrokerConfig } from './kafka-config.js';
import { KafkaEventBus } from './kafka-event-bus.js';

/**
 * Provides the EventBus port, selected by BROKER_PROVIDER (NFR-023): `memory` (default; dev, tests and the
 * single-process run) or `kafka` (ADR-0013). Broker settings are validated here, so a bad or insecure config
 * stops the boot (fail-closed, plan section 5.1).
 */
@Global()
@Module({
  providers: [
    {
      provide: EventBus,
      useFactory: (): EventBus => {
        const config = parseBrokerConfig(process.env);
        return config.provider === 'kafka'
          ? new KafkaEventBus(config, createConfluentKafkaClient)
          : new InMemoryEventBus();
      },
    },
  ],
  exports: [EventBus],
})
export class MessagingModule {}
