import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { OutboxRelay } from './outbox.js';

/** Starts the relay with the Nest app and stops it (finishing the running pass) on shutdown. */
export class OutboxRelayLifecycle implements OnModuleInit, OnModuleDestroy {
  constructor(readonly relay: OutboxRelay) {}

  onModuleInit(): void {
    this.relay.start();
  }

  async onModuleDestroy(): Promise<void> {
    await this.relay.stop();
  }
}
