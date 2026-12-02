import { type DynamicModule, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ServiceEnvModule } from '../../../libs/common/config/service-env.module.js';
import { GatewayIdentityModule } from '../../../libs/common/identity/gateway-identity.module.js';
import { IdentityModule } from '../../../libs/common/identity/identity.module.js';
import { type EventBus, MessagingModule } from '../../../libs/messaging/index.js';
import { ActivityModule } from './activity/activity.module.js';

/**
 * Root module of activity-service (plan section 2): its own MongoDB connection (juthoor_activity), the activity
 * domain, the bus and the signed-identity guard. It trusts identity only from the gateway signature (plan section 3).
 * Nothing of the verification domain is imported.
 */
@Module({})
export class ActivityServiceModule {
  static forRoot(env: Record<string, string | undefined>, options: { eventBus?: EventBus } = {}): DynamicModule {
    return {
      module: ActivityServiceModule,
      imports: [
        ServiceEnvModule.forRoot(env),
        MongooseModule.forRoot(env['MONGODB_URI'] as string),
        IdentityModule.register(GatewayIdentityModule.register(env)),
        MessagingModule.forRoot(env, {
          service: 'activity-service',
          ...(options.eventBus ? { eventBus: options.eventBus } : {}),
        }),
        ActivityModule,
      ],
    };
  }
}
