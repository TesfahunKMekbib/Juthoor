import 'reflect-metadata';
import { Logger, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ThrottlerStorageService } from '@nestjs/throttler';
import { assertDevParticipantAllowed, devParticipantMode } from '../../../libs/common/config/dev-participant-mode.js';
import { PARTICIPANT_RESOLVER, type ParticipantResolver } from '../../../libs/common/identity/participant.js';
import { createGatewayHandler, type GatewayDeps } from './gateway-handler.js';
import { type GatewayConfig, loadGatewayConfig } from './gateway-config.js';
import { GatewayModule } from './gateway.module.js';
import { httpHealthProbe } from './health.js';
import { RateLimiter } from './rate-limiter.js';
import { createUpstreamProxy, upstreamAgent } from './upstream-proxy.js';

export interface GatewayOverrides {
  resolver?: ParticipantResolver;
  logger?: false;
}

/**
 * Builds the gateway app without listening. Used by main.ts and the e2e tests. Body parsing is off so uploads stream
 * through untouched. Fails fast on bad configuration before anything listens (ADR-0010, plan section 5).
 */
export async function createGatewayApp(
  env: Record<string, string | undefined>,
  overrides: GatewayOverrides = {},
): Promise<{ app: INestApplication; config: GatewayConfig }> {
  assertDevParticipantAllowed(env);
  const config = loadGatewayConfig(env);
  const app = await NestFactory.create(await GatewayModule.forRoot(env, config), {
    bodyParser: false,
    ...(overrides.logger === false ? { logger: false } : {}),
  });
  app.getHttpAdapter().getInstance().disable?.('x-powered-by'); // no framework banner (NFR-033)
  if (devParticipantMode(env) === 'enabled') {
    const { devParticipantHeader } = await import('../../../src/dev/dev-participant.js');
    app.use(devParticipantHeader); // ADR-0010 section 5: visible marker on every response
  }
  const resolver = overrides.resolver ?? app.get<ParticipantResolver>(PARTICIPANT_RESOLVER, { strict: false });
  const accessLog = new Logger('Gateway');
  const deps: GatewayDeps = {
    config,
    resolver,
    limiter: new RateLimiter(config.rateLimit, app.get(ThrottlerStorageService)),
    proxy: createUpstreamProxy(config),
    probe: httpHealthProbe(upstreamAgent(config)),
    log: (e) => accessLog.log(`${e.method} ${e.route} ${e.status} ${e.latencyMs}ms rid=${e.requestId}`),
  };
  app.use(createGatewayHandler(deps));
  app.enableShutdownHooks();
  return { app, config };
}
