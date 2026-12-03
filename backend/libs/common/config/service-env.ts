/**
 * Per-service process settings shared by the three entry points (ADR-0013, plan arch-microservices sections 5 and 5.1).
 * Pure: the functions only read or fill the env object they are given. Messages name variables, never values.
 */
type Env = Record<string, string | undefined>;

export const SERVICE_NAMES = ['api-gateway', 'activity-service', 'verification-service'] as const;
export type ServiceName = (typeof SERVICE_NAMES)[number];

/** Gateway 3000 (the Flutter default API_BASE_URL), activity 3001, verification 3002 (plan section 2). */
export const SERVICE_PORTS: Record<ServiceName, number> = {
  'api-gateway': 3000,
  'activity-service': 3001,
  'verification-service': 3002,
};

const DEV_MONGO_HOST = 'mongodb://127.0.0.1:27017';
const DEV_ACTIVITY_URL = 'http://127.0.0.1:3001';
const DEV_VERIFICATION_URL = 'http://127.0.0.1:3002';

/**
 * Non-secret defaults that apply ONLY when NODE_ENV is exactly "development" (never production or test). Secrets
 * (keys, passwords) have no default anywhere: they must be configured explicitly.
 */
const DEV_DEFAULTS: Record<ServiceName, Record<string, string>> = {
  'api-gateway': { ACTIVITY_SERVICE_URL: DEV_ACTIVITY_URL, VERIFICATION_SERVICE_URL: DEV_VERIFICATION_URL },
  'activity-service': {
    MONGODB_URI: `${DEV_MONGO_HOST}/juthoor_activity`,
    BROKER_BROKERS: '127.0.0.1:9092',
    BROKER_SECURITY_PROTOCOL: 'plaintext',
  },
  'verification-service': {
    MONGODB_URI: `${DEV_MONGO_HOST}/juthoor_verification`,
    ACTIVITY_SERVICE_URL: DEV_ACTIVITY_URL,
    BROKER_BROKERS: '127.0.0.1:9092',
    BROKER_SECURITY_PROTOCOL: 'plaintext',
  },
};

const isUnset = (v: string | undefined): boolean => v === undefined || v.trim() === '';

/**
 * Fills unset variables of `env` in place and returns the names it filled. In every environment: `PORT` and, for the
 * broker services, `BROKER_GROUP_ID` / `BROKER_SELF_PRODUCER` (the identity of the binary that runs). Only with
 * NODE_ENV=development: the localhost URLs, databases and broker of `DEV_DEFAULTS`.
 */
export function applyServiceDefaults(env: Env, service: ServiceName): string[] {
  const filled: string[] = [];
  const set = (name: string, value: string) => {
    if (!isUnset(env[name])) return;
    env[name] = value;
    filled.push(name);
  };
  set('PORT', String(SERVICE_PORTS[service]));
  if (service !== 'api-gateway') {
    set('BROKER_GROUP_ID', service);
    set('BROKER_SELF_PRODUCER', service);
  }
  if (env['NODE_ENV'] === 'development') {
    for (const [name, value] of Object.entries(DEV_DEFAULTS[service])) set(name, value);
  }
  return filled;
}

export class ServiceConfigError extends Error {
  constructor(
    readonly service: ServiceName,
    readonly problems: string[],
  ) {
    super(`Invalid ${service} configuration: ${problems.join('; ')}`);
    this.name = 'ServiceConfigError';
  }
}

/**
 * Runs every check, so the operator sees all configuration problems at once instead of one per restart. A check
 * that throws contributes its message (the config parsers never put values in messages).
 */
export function runConfigChecks(service: ServiceName, checks: ReadonlyArray<() => unknown>): void {
  const problems: string[] = [];
  for (const check of checks) {
    try {
      check();
    } catch (e) {
      const list = (e as { problems?: unknown } | null)?.problems;
      if (Array.isArray(list) && list.every((p) => typeof p === 'string')) problems.push(...(list as string[]));
      else problems.push(e instanceof Error ? e.message : 'unknown configuration error');
    }
  }
  if (problems.length) throw new ServiceConfigError(service, problems);
}

export const NODE_ENVS = ['development', 'test', 'production'] as const;

/**
 * NODE_ENV must be set to exactly one of development, test or production. Every safety rule keys off it (dev defaults,
 * dev participant, AI provider guard, plaintext refusal), so a typo or an unset value must not silently mean "not
 * production".
 */
export function assertNodeEnv(env: Env): void {
  if (!(NODE_ENVS as readonly string[]).includes(env['NODE_ENV'] ?? '')) {
    throw new Error(`NODE_ENV must be one of: ${NODE_ENVS.join(', ')}`);
  }
}

/**
 * MONGODB_URI: required (every service owns its database, plan section 2) and, in production, encrypted in transit
 * (`tls=true` / `ssl=true`, or `mongodb+srv:` which implies TLS; NFR-005, plan section 5.1).
 */
export function requireMongoUri(env: Env): string {
  const uri = (env['MONGODB_URI'] ?? '').trim();
  if (!uri) throw new Error('MONGODB_URI is required');
  if (!/^mongodb(\+srv)?:\/\//.test(uri)) throw new Error('MONGODB_URI must be a mongodb:// or mongodb+srv:// URI');
  const production = (env['NODE_ENV'] ?? '').trim().toLowerCase() === 'production';
  if (production && !uri.startsWith('mongodb+srv://') && !/[?&](tls|ssl)=true(&|$)/i.test(uri)) {
    throw new Error('MONGODB_URI must enable TLS (tls=true) in production (NFR-005)');
  }
  return uri;
}
