import { assertDevParticipantAllowed } from '../../../libs/common/config/dev-participant-mode.js';
import { assertNodeEnv, requireMongoUri, runConfigChecks } from '../../../libs/common/config/service-env.js';
import { resolveActivityServiceUrl, resolveInternalServiceKey } from '../../../libs/common/internal/internal-config.js';
import { resolveServerTls, type ServerTls } from '../../../libs/common/tls/index.js';
import { assertAiProviderAllowed, parseAiConfig } from '../../../libs/integration/ai/ai-config.js';
import { parseOutboxConfig, requireSeparateProcessBroker } from '../../../libs/messaging/index.js';
import { parseVerificationConfig, parseWorkerConfig } from './verification/verification-config.js';

type Env = Record<string, string | undefined>;

export interface VerificationServiceConfig {
  port: number;
  tls: ServerTls;
}

const PORT_PROBLEM = 'PORT must be an integer between 1 and 65535';

/**
 * Validates everything verification-service needs before it listens (ADR-0010, ADR-0012, plan sections 5 and 5.1)
 * and reports all problems at once. It has no participant routes, so it needs no signing key. The bus must be Kafka
 * unless a test injects one (`checkBroker=false`).
 */
export function loadVerificationServiceConfig(
  env: Env,
  options: { checkBroker: boolean; warn?: (msg: string) => void },
): VerificationServiceConfig {
  let port = 0;
  let tls = { mode: 'plain' } as ServerTls;
  runConfigChecks('verification-service', [
    () => assertNodeEnv(env),
    () => assertDevParticipantAllowed(env),
    () => {
      const n = Number((env['PORT'] ?? '').trim());
      if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(PORT_PROBLEM);
      port = n;
    },
    () => requireMongoUri(env),
    () => resolveInternalServiceKey(env),
    () => resolveActivityServiceUrl(env),
    () => assertAiProviderAllowed(env),
    () => parseAiConfig(env),
    () => parseVerificationConfig(env),
    () => parseWorkerConfig(env),
    () => parseOutboxConfig(env),
    () => (tls = resolveServerTls(env, undefined, options.warn)),
    () => options.checkBroker && requireSeparateProcessBroker(env, 'verification-service'),
  ]);
  return { port, tls };
}
