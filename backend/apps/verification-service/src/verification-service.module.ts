import { type DynamicModule, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ServiceEnvModule } from '../../../libs/common/config/service-env.module.js';
import { type EventBus, MessagingModule } from '../../../libs/messaging/index.js';
import { HealthController } from './health.controller.js';
import { VerificationModule } from './verification/verification.module.js';

/**
 * Root module of verification-service (plan section 2): its own MongoDB connection (juthoor_verification), jobs,
 * worker, agent, AI, audit, its outbox and the bus. It reads activities only through the internal HTTP API of
 * activity-service; nothing of the activity domain is imported. It has no participant routes, only `GET /health`.
 */
@Module({})
export class VerificationServiceModule {
  static forRoot(env: Record<string, string | undefined>, options: { eventBus?: EventBus } = {}): DynamicModule {
    return {
      module: VerificationServiceModule,
      imports: [
        ServiceEnvModule.forRoot(env),
        MongooseModule.forRoot(env['MONGODB_URI'] as string),
        MessagingModule.forRoot(env, {
          service: 'verification-service',
          ...(options.eventBus ? { eventBus: options.eventBus } : {}),
        }),
        VerificationModule,
      ],
      controllers: [HealthController],
    };
  }
}
