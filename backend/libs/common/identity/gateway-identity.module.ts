import { type DynamicModule, Logger, Module } from '@nestjs/common';
import { GatewayParticipantResolver } from './gateway-participant.resolver.js';
import { MAX_SKEW_MS, parseReplayCapacity, parseSigningKey, ReplayGuard } from './gateway-signing.js';
import { PARTICIPANT_RESOLVER } from './participant.js';

const WARN_EVERY_MS = 60_000;

/** Binds PARTICIPANT_RESOLVER to the gateway-signed identity; pass it to `IdentityModule.register`. */
@Module({})
export class GatewayIdentityModule {
  static register(env: Readonly<Record<string, string | undefined>>): DynamicModule {
    const key = parseSigningKey(env['GATEWAY_SIGNING_KEY']);
    const capacity = parseReplayCapacity(env);
    const logger = new Logger('GatewayIdentity');
    let lastWarn = 0;
    const replay = new ReplayGuard(MAX_SKEW_MS * 2, capacity, () => {
      const now = Date.now();
      if (now - lastWarn < WARN_EVERY_MS) return;
      lastWarn = now;
      logger.warn(
        `Replay guard is full (capacity ${capacity}); signed requests are refused. Raise GATEWAY_REPLAY_CAPACITY.`,
      );
    });
    return {
      module: GatewayIdentityModule,
      providers: [{ provide: PARTICIPANT_RESOLVER, useValue: new GatewayParticipantResolver(key, replay) }],
      exports: [PARTICIPANT_RESOLVER],
    };
  }
}
