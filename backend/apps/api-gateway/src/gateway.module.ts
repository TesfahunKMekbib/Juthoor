import { type DynamicModule, Module, type Type } from '@nestjs/common';
import { ThrottlerStorageService } from '@nestjs/throttler';
import { devParticipantMode } from '../../../libs/common/config/dev-participant-mode.js';
import { IdentityModule } from '../../../libs/common/identity/identity.module.js';
import { type GatewayConfig, loadGatewayConfig } from './gateway-config.js';

export const GATEWAY_CONFIG = Symbol('GATEWAY_CONFIG');

@Module({})
export class GatewayModule {
  /**
   * Root module of the gateway. The development participant (ADR-0010) is loaded through a dynamic import, only when
   * NODE_ENV=development and JUTHOOR_DEV_PARTICIPANT=true; with it off every participant route answers 401. This is
   * the gateway's only identity seam: a token resolver (FR-001, later) replaces `resolverModule`, nothing else changes.
   */
  static async forRoot(env: Record<string, string | undefined>, config?: GatewayConfig): Promise<DynamicModule> {
    let resolverModule: Type<unknown> | undefined;
    if (devParticipantMode(env) === 'enabled') {
      resolverModule = (await import('../../../src/dev/dev-participant.module.js')).DevParticipantModule;
    }
    return {
      module: GatewayModule,
      imports: [IdentityModule.register(resolverModule)],
      providers: [
        { provide: GATEWAY_CONFIG, useValue: config ?? loadGatewayConfig(env) },
        ThrottlerStorageService, // in-memory store; cleared on shutdown (plan section 3.1)
      ],
    };
  }
}
