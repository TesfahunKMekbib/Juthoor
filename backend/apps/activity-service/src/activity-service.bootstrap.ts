import 'reflect-metadata';
import { type INestApplication, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { applyServiceDefaults } from '../../../libs/common/config/service-env.js';
import { ApiExceptionFilter } from '../../../libs/common/errors/http-exception.filter.js';
import { applyApiPrefix } from '../../../libs/common/http/global-prefix.js';
import type { EventBus } from '../../../libs/messaging/index.js';
import { type ActivityServiceConfig, loadActivityServiceConfig } from './activity-service.config.js';
import { ActivityServiceModule } from './activity-service.module.js';

export interface ActivityServiceOverrides {
  /** TEST HARNESS ONLY (shared in-memory bus); refused in production. `main.ts` never passes it. */
  eventBus?: EventBus;
  logger?: false;
}

/**
 * Builds activity-service without listening (used by main.ts and the e2e harness). Fails fast on bad configuration
 * before anything listens; serves HTTPS when TLS_* is set and refuses plaintext in production (NFR-005).
 * Fills the documented defaults of `env` in place (see `applyServiceDefaults`).
 */
export async function createActivityServiceApp(
  env: Record<string, string | undefined>,
  overrides: ActivityServiceOverrides = {},
): Promise<{ app: INestApplication; config: ActivityServiceConfig }> {
  const defaulted = applyServiceDefaults(env, 'activity-service');
  const log = new Logger('ActivityService');
  const config = loadActivityServiceConfig(env, {
    checkBroker: !overrides.eventBus,
    warn: (m) => overrides.logger === false || log.warn(m),
  });
  if (defaulted.length && overrides.logger !== false) log.log(`Defaults applied for: ${defaulted.join(', ')}`);
  const app = await NestFactory.create(
    ActivityServiceModule.forRoot(env, overrides.eventBus ? { eventBus: overrides.eventBus } : {}),
    {
      ...(config.tls.mode === 'https' ? { httpsOptions: config.tls.options } : {}),
      ...(overrides.logger === false ? { logger: false } : {}),
    },
  );
  applyApiPrefix(app);
  app.useGlobalFilters(new ApiExceptionFilter());
  app.enableShutdownHooks(); // stops the outbox relay and the bus cleanly (FR-015, FR-028)
  return { app, config };
}
