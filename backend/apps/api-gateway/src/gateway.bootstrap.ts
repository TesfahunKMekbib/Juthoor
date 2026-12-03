import 'reflect-metadata';
import { Logger, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ThrottlerStorageService } from '@nestjs/throttler';
import { assertDevParticipantAllowed, devParticipantMode } from '../../../libs/common/config/dev-participant-mode.js';
import { applyServiceDefaults, assertNodeEnv, runConfigChecks } from '../../../libs/common/config/service-env.js';
import { resolveServerTls, type ServerTls } from '../../../libs/common/tls/index.js';
import { PARTICIPANT_RESOLVER, type ParticipantResolver } from '../../../libs/common/identity/participant.js';
import { createCorsPolicy } from './cors.js';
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
 * through untouched. Fails fast on bad configuration before anything listens (ADR-0010, plan sections 5 and 5.1):
 * HTTPS when TLS_* is set, plaintext refused in production (NFR-005). Fills the documented defaults of `env` in place.
 */
export async function createGatewayApp(
  env: Record<string, string | undefined>,
  overrides: GatewayOverrides = {},
): Promise<{ app: INestApplication; config: GatewayConfig }> {
  const defaulted = applyServiceDefaults(env, 'api-gateway');
  const log = new Logger('Gateway');
  let config = undefined as GatewayConfig | undefined;
  let tls = { mode: 'plain' } as ServerTls;
  runConfigChecks('api-gateway', [
    () => assertNodeEnv(env),
    () => assertDevParticipantAllowed(env),
    () => (config = loadGatewayConfig(env)),
    () => (tls = resolveServerTls(env, undefined, (m) => overrides.logger === false || log.warn(m))),
  ]);
  if (!config) throw new Error('unreachable: configuration checks passed without a gateway config');
  if (defaulted.length && overrides.logger !== false) log.log(`Defaults applied for: ${defaulted.join(', ')}`);
  const app = await NestFactory.create(await GatewayModule.forRoot(env, config), {
    bodyParser: false,
    ...(tls.mode === 'https' ? { httpsOptions: tls.options } : {}),
    ...(overrides.logger === false ? { logger: false } : {}),
  });
  app.getHttpAdapter().getInstance().disable?.('x-powered-by'); // no framework banner (NFR-033)
  if (devParticipantMode(env) === 'enabled') {
    const { devParticipantHeader } = await import('./dev/dev-participant.js');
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
    cors: createCorsPolicy(config.corsAllowedOrigins),
    log: (e) => accessLog.log(`${e.method} ${e.route} ${e.status} ${e.latencyMs}ms rid=${e.requestId}`),
  };
  app.use(createGatewayHandler(deps));
  app.enableShutdownHooks();
  return { app, config };
}
