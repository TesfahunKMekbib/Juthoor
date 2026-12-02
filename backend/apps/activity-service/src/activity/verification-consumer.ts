import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { isValidObjectId, Types } from 'mongoose';
import type { EventEnvelope } from '../../../../libs/contracts/index.js';
import type { EventBus } from '../../../../libs/messaging/index.js';
import type { ActivitiesService } from './activities.service.js';

/**
 * Applies verification-service results to activities (plan section 2 step 5; FR-026-028, FR-054). Delivery is
 * at-least-once and unordered, so safety comes from the conditional updates in ActivitiesService, not from
 * the handlers: a duplicate or late delivery matches no document and is a no-op, and a "deferred" that arrives
 * after the decision, or a "retrying" after "failedPermanently", changes nothing. A handler error is rethrown: the
 * bus rejects `publish`, the relay leaves the outbox entry unsent and republishes it after its lease (parked after
 * OUTBOX_MAX_ATTEMPTS; Kafka: retry then dead-letter), so a failure never loses the event. Logs carry ids only.
 */
export class VerificationConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('VerificationConsumer');
  private readonly unsubscribe: (() => void)[] = [];

  constructor(
    private readonly activities: Pick<ActivitiesService, 'decide' | 'markPending'>,
    private readonly bus: EventBus,
  ) {}

  onModuleInit(): void {
    this.unsubscribe.push(
      this.bus.subscribe('VerificationDecided', (e) => this.onDecided(e)),
      this.bus.subscribe('VerificationDeferred', (e) => this.onDeferred(e)),
    );
  }

  onModuleDestroy(): void {
    for (const off of this.unsubscribe.splice(0)) off();
  }

  async onDecided(e: EventEnvelope<'VerificationDecided'>): Promise<void> {
    if (!isValidObjectId(e.activityId)) return this.skip(e.eventId);
    await this.activities.decide(new Types.ObjectId(e.activityId), e.payload.status, e.payload.reasonCode);
  }

  async onDeferred(e: EventEnvelope<'VerificationDeferred'>): Promise<void> {
    if (!isValidObjectId(e.activityId)) return this.skip(e.eventId);
    await this.activities.markPending(new Types.ObjectId(e.activityId), e.payload.reasonCode);
  }

  private skip(eventId: string): void {
    this.logger.warn(`Ignored event with an invalid activity id (eventId=${eventId})`);
  }
}
