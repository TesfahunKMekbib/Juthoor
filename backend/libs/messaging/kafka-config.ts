import { readFileSync } from 'node:fs';
import { TLS_ENV } from '../common/tls/index.js';
import { PRODUCERS, type Producer } from '../contracts/index.js';

type Env = Readonly<Record<string, string | undefined>>;
type FileReader = (path: string) => Buffer;

export const BROKER_PROVIDERS = ['memory', 'kafka'] as const;
export type BrokerProvider = (typeof BROKER_PROVIDERS)[number];
export const SECURITY_PROTOCOLS = ['plaintext', 'ssl', 'sasl_plaintext', 'sasl_ssl'] as const;
export type SecurityProtocol = (typeof SECURITY_PROTOCOLS)[number];
export const SASL_MECHANISMS = ['scram-sha-256', 'scram-sha-512', 'plain'] as const;
export type SaslMechanism = (typeof SASL_MECHANISMS)[number];

export interface KafkaSasl {
  readonly mechanism: SaslMechanism;
  readonly username: string;
  readonly password: string;
}

export interface KafkaBusConfig {
  readonly provider: 'kafka';
  readonly brokers: readonly string[];
  readonly clientId: string;
  /** One consumer group per service (plan section 2): every service reads each topic independently. */
  readonly groupId: string;
  readonly securityProtocol: SecurityProtocol;
  /** Path handed to librdkafka as `ssl.ca.location`; replaces the system trust store when set. */
  readonly sslCaFile: string | null;
  readonly sasl: KafkaSasl | null;
  readonly createTopics: boolean;
  /** The one producer identity this process may publish as (spoofing guard, NFR-033). */
  readonly self: Producer;
  /** Upper bound for one handler call; a timeout counts as a failure (retry, then the DLQ). */
  readonly handlerTimeoutMs: number;
  /** `max.poll.interval.ms` / rebalance timeout; the worst-case handling time of a message stays below it. */
  readonly pollIntervalMs: number;
  readonly partitions: number;
  readonly replicationFactor: number;
  readonly retry: { readonly maxAttempts: number; readonly initialMs: number; readonly maxMs: number };
}

export type BrokerConfig = { readonly provider: 'memory' } | KafkaBusConfig;

export type BrokerConfigErrorCode =
  | 'broker.invalidProvider'
  | 'broker.invalidValue'
  | 'broker.tlsRequired'
  | 'broker.saslIncomplete'
  | 'broker.saslUnexpected'
  | 'broker.caUnreadable';

/** Messages carry variable names and codes only, never values, paths or credentials (NFR-033). */
export class BrokerConfigError extends Error {
  constructor(
    readonly code: BrokerConfigErrorCode,
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = 'BrokerConfigError';
  }
}

const text = (env: Env, name: string): string => (env[name] ?? '').trim();

function oneOf<T extends string>(env: Env, name: string, allowed: readonly T[], fallback?: T): T {
  const raw = text(env, name).toLowerCase();
  if (!raw && fallback !== undefined) return fallback;
  if (!(allowed as readonly string[]).includes(raw)) {
    throw new BrokerConfigError('broker.invalidValue', `${name} must be one of: ${allowed.join(', ')}.`);
  }
  return raw as T;
}

function int(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = text(env, name);
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new BrokerConfigError('broker.invalidValue', `${name} must be an integer from ${min} to ${max}.`);
  }
  return n;
}

function required(env: Env, name: string, pattern: RegExp): string {
  const raw = text(env, name);
  if (!pattern.test(raw)) throw new BrokerConfigError('broker.invalidValue', `${name} is missing or malformed.`);
  return raw;
}

const HOST_PORT = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?:\d{1,5}$/;
const IDENTIFIER = /^[A-Za-z0-9._-]{1,128}$/;

function parseBrokers(env: Env): string[] {
  const list = text(env, 'BROKER_BROKERS')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length === 0 || list.some((b) => !HOST_PORT.test(b) || Number(b.split(':').pop()) > 65535)) {
    throw new BrokerConfigError('broker.invalidValue', 'BROKER_BROKERS must be a comma-separated host:port list.');
  }
  return list;
}

/** Same rule as `libs/common/tls`: NODE_ENV=production or TLS_REQUIRED=true demands encryption in transit (NFR-005). */
function tlsRequired(env: Env): boolean {
  const flag = text(env, TLS_ENV.required).toLowerCase();
  if (flag !== '' && flag !== 'true' && flag !== 'false') {
    throw new BrokerConfigError('broker.invalidValue', `${TLS_ENV.required} must be "true" or "false".`);
  }
  return flag === 'true' || text(env, 'NODE_ENV').toLowerCase() === 'production';
}

/**
 * Reads BROKER_* settings (plan sections 4, 5, 5.1) and fails closed at boot. `BROKER_PROVIDER=memory` (default)
 * needs nothing else. `kafka` needs BROKER_BROKERS, BROKER_GROUP_ID and an explicit BROKER_SECURITY_PROTOCOL; in
 * production (or TLS_REQUIRED=true) the protocol must be `ssl` or `sasl_ssl`. SASL credentials are required with
 * a `sasl_*` protocol and rejected otherwise. `BROKER_SSL_CA_FILE` (-> `ssl.ca.location`) must be readable.
 */
export function parseBrokerConfig(env: Env, read: FileReader = (p) => readFileSync(p)): BrokerConfig {
  const provider = oneOf(env, 'BROKER_PROVIDER', BROKER_PROVIDERS, 'memory');
  if (provider === 'memory') return { provider };

  const groupId = required(env, 'BROKER_GROUP_ID', IDENTIFIER);
  const securityProtocol = oneOf(env, 'BROKER_SECURITY_PROTOCOL', SECURITY_PROTOCOLS);
  const tls = securityProtocol === 'ssl' || securityProtocol === 'sasl_ssl';
  const mustUseTls = tlsRequired(env); // always evaluated so a malformed TLS_REQUIRED fails the boot
  if (!tls && mustUseTls) {
    throw new BrokerConfigError(
      'broker.tlsRequired',
      `BROKER_SECURITY_PROTOCOL must be ssl or sasl_ssl in production or when ${TLS_ENV.required}=true.`,
    );
  }

  const wantsSasl = securityProtocol === 'sasl_ssl' || securityProtocol === 'sasl_plaintext';
  const mechanismRaw = text(env, 'BROKER_SASL_MECHANISM');
  const username = text(env, 'BROKER_SASL_USERNAME');
  const password = env['BROKER_SASL_PASSWORD'] ?? '';
  let sasl: KafkaSasl | null = null;
  if (wantsSasl) {
    if (!mechanismRaw || !username || !password) {
      throw new BrokerConfigError(
        'broker.saslIncomplete',
        'BROKER_SASL_MECHANISM, BROKER_SASL_USERNAME and BROKER_SASL_PASSWORD are required with a sasl_* protocol.',
      );
    }
    const mechanism = oneOf(env, 'BROKER_SASL_MECHANISM', SASL_MECHANISMS);
    if (mechanism === 'plain' && !tls) {
      throw new BrokerConfigError('broker.tlsRequired', 'SASL PLAIN is only allowed over TLS (sasl_ssl).');
    }
    sasl = { mechanism, username, password };
  } else if (mechanismRaw || username || password) {
    throw new BrokerConfigError('broker.saslUnexpected', 'BROKER_SASL_* is set but the protocol has no SASL.');
  }

  const sslCaFile: string | null = text(env, 'BROKER_SSL_CA_FILE') || null;
  if (sslCaFile !== null) {
    if (!tls) throw new BrokerConfigError('broker.invalidValue', 'BROKER_SSL_CA_FILE needs a TLS protocol.');
    try {
      if (read(sslCaFile).length === 0) throw new Error('empty');
    } catch {
      throw new BrokerConfigError('broker.caUnreadable', 'BROKER_SSL_CA_FILE is not a readable, non-empty file.');
    }
  }

  const selfRaw = text(env, 'BROKER_SELF_PRODUCER');
  if (!(PRODUCERS as readonly string[]).includes(selfRaw)) {
    throw new BrokerConfigError('broker.invalidValue', `BROKER_SELF_PRODUCER must be one of: ${PRODUCERS.join(', ')}.`);
  }
  const createFlag = text(env, 'BROKER_CREATE_TOPICS').toLowerCase();
  if (createFlag !== '' && createFlag !== 'true' && createFlag !== 'false') {
    throw new BrokerConfigError('broker.invalidValue', 'BROKER_CREATE_TOPICS must be "true" or "false".');
  }
  const initialMs = int(env, 'BROKER_RETRY_INITIAL_MS', 200, 1, 60_000);
  const maxMs = int(env, 'BROKER_RETRY_MAX_MS', 10_000, 1, 600_000);
  if (maxMs < initialMs) {
    throw new BrokerConfigError(
      'broker.invalidValue',
      'BROKER_RETRY_MAX_MS must not be below BROKER_RETRY_INITIAL_MS.',
    );
  }

  const retry = {
    maxAttempts: int(env, 'BROKER_RETRY_MAX_ATTEMPTS', 5, 1, 100),
    initialMs,
    maxMs,
  };
  const handlerTimeoutMs = int(env, 'BROKER_HANDLER_TIMEOUT_MS', 30_000, 100, 3_600_000);
  const pollIntervalMs = int(env, 'BROKER_MAX_POLL_INTERVAL_MS', 300_000, 10_000, 86_400_000);
  // Worst case for one message: every attempt times out and every backoff is the longest. Beyond the poll interval the
  // broker would assume the consumer died and rebalance mid-handler (duplicate processing).
  if (retry.maxAttempts * handlerTimeoutMs + (retry.maxAttempts - 1) * maxMs >= pollIntervalMs) {
    throw new BrokerConfigError(
      'broker.invalidValue',
      'BROKER_RETRY_MAX_ATTEMPTS x BROKER_HANDLER_TIMEOUT_MS plus the backoff must stay below BROKER_MAX_POLL_INTERVAL_MS.',
    );
  }

  return {
    provider,
    brokers: parseBrokers(env),
    clientId: text(env, 'BROKER_CLIENT_ID') ? required(env, 'BROKER_CLIENT_ID', IDENTIFIER) : groupId,
    groupId,
    securityProtocol,
    sslCaFile,
    sasl,
    // Production brokers use ACLs without create rights (plan section 7): topics are created by the platform.
    createTopics: createFlag === '' ? text(env, 'NODE_ENV').toLowerCase() !== 'production' : createFlag === 'true',
    self: selfRaw as Producer,
    handlerTimeoutMs,
    pollIntervalMs,
    partitions: int(env, 'BROKER_TOPIC_PARTITIONS', 3, 1, 1000),
    replicationFactor: int(env, 'BROKER_TOPIC_REPLICATION', 1, 1, 10),
    retry,
  };
}
