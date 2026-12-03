import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SERVICE_ENV, type ServiceEnv } from '../../../../libs/common/config/service-env.module.js';
import { resolveInternalServiceKey } from '../../../../libs/common/internal/internal-config.js';
import { INTERNAL_SERVICE_KEY, ServiceKeyGuard } from '../../../../libs/common/internal/service-key.guard.js';
import { EventBus, OutboxRelay, OutboxRelayLifecycle, parseOutboxConfig } from '../../../../libs/messaging/index.js';
import { createLocationCipher } from '../../../../libs/common/config/app-config.js';
import { ImageModule } from '../../../../libs/integration/image/image.module.js';
import { StorageModule } from '../../../../libs/integration/storage/storage.module.js';
import { ActivitiesController } from './activities.controller.js';
import { ActivitiesService } from './activities.service.js';
import { ActivityType, ActivityTypeSchema } from './activity-type.schema.js';
import { ActivityOutboxStore } from './activity-outbox.store.js';
import { ActivityTypesController } from './activity-types.controller.js';
import { ActivityTypesService } from './activity-types.service.js';
import { Activity, ActivitySchema } from './activity.schema.js';
import { LOCATION_CIPHER } from './activity.tokens.js';
import { HealthController } from './health.controller.js';
import { InternalActivitiesController } from './internal-activities.controller.js';
import { OutboxBackfill } from './outbox-backfill.js';
import { VerificationConsumer } from './verification-consumer.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Activity.name, schema: ActivitySchema },
      { name: ActivityType.name, schema: ActivityTypeSchema },
    ]),
    StorageModule,
    ImageModule,
  ],
  controllers: [HealthController, ActivityTypesController, ActivitiesController, InternalActivitiesController],
  providers: [
    ActivitiesService,
    ActivityTypesService,
    // One place turns the configured key (hex or base64) into the cipher (NFR-004).
    {
      provide: LOCATION_CIPHER,
      useFactory: (env: ServiceEnv) => createLocationCipher(env['LOCATION_ENCRYPTION_KEY']),
      inject: [SERVICE_ENV],
    },
    // Service key for /internal/** (plan section 7); invalid or missing-in-production fails the boot.
    {
      provide: INTERNAL_SERVICE_KEY,
      useFactory: (env: ServiceEnv) => resolveInternalServiceKey(env),
      inject: [SERVICE_ENV],
    },
    ServiceKeyGuard,
    ActivityOutboxStore,
    {
      provide: OutboxRelayLifecycle,
      useFactory: (store: ActivityOutboxStore, bus: EventBus, env: ServiceEnv) => {
        const cfg = parseOutboxConfig(env);
        return new OutboxRelayLifecycle(
          new OutboxRelay(store, bus, {
            pollMs: cfg.pollMs,
            batchSize: cfg.batchSize,
            maxAttempts: cfg.maxAttempts,
            retentionMs: cfg.retentionMs,
          }),
        );
      },
      inject: [ActivityOutboxStore, EventBus, SERVICE_ENV],
    },
    {
      provide: OutboxBackfill,
      useFactory: (activities: ActivitiesService) => new OutboxBackfill(activities),
      inject: [ActivitiesService],
    },
    {
      provide: VerificationConsumer,
      useFactory: (activities: ActivitiesService, bus: EventBus) => new VerificationConsumer(activities, bus),
      inject: [ActivitiesService, EventBus],
    },
  ],
  exports: [ActivitiesService, ActivityTypesService],
})
export class ActivityModule {}
