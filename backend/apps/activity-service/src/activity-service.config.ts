import { type AppConfig, loadAppConfig } from '../../../libs/common/config/app-config.js';
import { assertDevParticipantAllowed } from '../../../libs/common/config/dev-participant-mode.js';
import { assertNodeEnv, runConfigChecks } from '../../../libs/common/config/service-env.js';
import { parseSigningKey } from '../../../libs/common/identity/gateway-signing.js';
import { resolveInternalServiceKey } from '../../../libs/common/internal/internal-config.js';
import { resolveServerTls, type ServerTls } from '../../../libs/common/tls/index.js';
import { parseStorageConfig } from '../../../libs/integration/storage/storage-config.js';
import { parseOutboxConfig, requireSeparateProcessBroker } from '../../../libs/messaging/index.js';

type Env = Record<string, string | undefined>;

export interface ActivityServiceConfig {
  app: AppConfig;
  tls: ServerTls;
}

/**
 * Validates everything activity-service needs before it listens (ADR-0010, plan sections 5 and 5.1) and reports all
 * problems at once. Identity comes only from the gateway signature, so GATEWAY_SIGNING_KEY is required; the internal
 * API needs INTERNAL_SERVICE_KEY; the bus must be Kafka unless a test injects one (`checkBroker=false`).
 */
export function loadActivityServiceConfig(
  env: Env,
  options: { checkBroker: boolean; warn?: (msg: string) => void },
): ActivityServiceConfig {
  let app = undefined as AppConfig | undefined;
  let tls = { mode: 'plain' } as ServerTls;
  runConfigChecks('activity-service', [
    () => assertNodeEnv(env),
    () => assertDevParticipantAllowed(env),
    () => (app = loadAppConfig(env)),
    () => parseSigningKey(env['GATEWAY_SIGNING_KEY']),
    () => resolveInternalServiceKey(env),
    () => parseOutboxConfig(env),
    () => parseStorageConfig(env),
    () => (tls = resolveServerTls(env, undefined, options.warn)),
    () => options.checkBroker && requireSeparateProcessBroker(env, 'activity-service'),
  ]);
  if (!app) throw new Error('unreachable: configuration checks passed without an app config');
  return { app, tls };
}
