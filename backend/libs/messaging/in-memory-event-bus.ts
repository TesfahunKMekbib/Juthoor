import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import { validateEnvelope, type EventEnvelope, type EventType } from '../contracts/index.js';
import { EventBus, type EventHandler } from './event-bus.js';

/**
 * In-process adapter for the single-process run and for tests (replaces the former EventsService).
 * `publish` resolves only after every subscriber has finished and REJECTS if any failed (without hiding the others:
 * all of them run). The outbox relay then leaves the entry unsent and retries after its lease, so a handler failure
 * can never silently lose an event (FR-015, FR-028). Delivery to sync handlers happens before `publish` returns;
 * the publisher's own work (a stored activity) is unaffected because publishers only publish from the relay.
 *
 * Envelopes are validated on both sides (NFR-004, NFR-007): `publish` rejects an invalid one before emitting,
 * and the consume wrapper drops one that arrives invalid. The Kafka adapter (T5) MUST do the same, because
 * broker messages are untrusted input.
 */
@Injectable()
export class InMemoryEventBus extends EventBus {
  private readonly emitter = new EventEmitter();
  private readonly logger = new Logger(InMemoryEventBus.name);

  async publish<K extends EventType>(envelope: EventEnvelope<K>): Promise<void> {
    const checked = validateEnvelope(envelope);
    if (!checked.ok) {
      // The message names fields only, never values.
      throw new Error(`Invalid event envelope: ${checked.errors.join('; ')}`);
    }
    const deliveries = this.emitter.listeners(envelope.type).map((l) => {
      try {
        return Promise.resolve((l as Delivery<K>)(envelope));
      } catch (err) {
        return Promise.reject(err);
      }
    });
    const results = await Promise.allSettled(deliveries);
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed > 0) throw new Error(`${failed} subscriber(s) failed for ${envelope.type}`);
  }

  /** Async handlers are awaited by `publish`; their failures are logged here (type and activityId only). */
  subscribe<K extends EventType>(type: K, handler: EventHandler<K>): () => void {
    // Log only the event type and idempotency key, never the payload (personal data) or the error text.
    const fail = (envelope: EventEnvelope<K>, err: unknown) =>
      this.logger.error(
        `Subscriber for ${type} failed (activityId=${envelope.activityId}): ${err instanceof Error ? err.name : 'error'}`,
      );
    const safe: Delivery<K> = (envelope) => {
      const checked = validateEnvelope(envelope);
      if (!checked.ok) {
        // Drop it; log the eventId (if it is a string) and the field-level reasons, never values.
        const id = typeof envelope?.eventId === 'string' ? envelope.eventId : 'unknown';
        this.logger.error(`Dropped invalid ${type} event (eventId=${id}): ${checked.errors.join('; ')}`);
        return Promise.resolve();
      }
      let pending: Promise<unknown>;
      try {
        pending = Promise.resolve(handler(envelope));
      } catch (err) {
        fail(envelope, err);
        return Promise.reject(err);
      }
      return pending.then(
        () => undefined,
        (err: unknown) => {
          fail(envelope, err);
          throw err;
        },
      );
    };
    this.emitter.on(type, safe);
    return () => {
      this.emitter.off(type, safe);
    };
  }
}

type Delivery<K extends EventType> = (envelope: EventEnvelope<K>) => Promise<void>;
