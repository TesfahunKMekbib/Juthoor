import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { ActivitiesService } from './activities.service.js';

/** Runs the idempotent upgrade backfill once at boot (see ActivitiesService.backfillSubmittedEvents). */
export class OutboxBackfill implements OnApplicationBootstrap {
  private readonly logger = new Logger('OutboxBackfill');

  constructor(private readonly activities: Pick<ActivitiesService, 'backfillSubmittedEvents'>) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      let added = 0;
      for (
        let n = await this.activities.backfillSubmittedEvents();
        n > 0;
        n = await this.activities.backfillSubmittedEvents()
      ) {
        added += n;
      }
      if (added > 0) this.logger.log(`Backfilled ${added} ActivitySubmitted outbox entries`);
    } catch {
      this.logger.error('Outbox backfill failed; it will be retried at the next boot');
    }
  }
}
