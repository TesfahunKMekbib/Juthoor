import { readFileSync } from 'node:fs';
import { parseSigningKey, SigningConfigError } from '../../../libs/common/identity/gateway-signing.js';
import { parseCorsOrigins } from './cors.js';
import { uploadLimits } from '../../../libs/common/config/app-config.js';

type Env = Readonly<Record<string, string | undefined>>;

export interface RateLimitConfig {
  enabled: boolean;
  participantPerMin: number;
  submitPerMin: number;
  anonIpPerMin: number;
}

export interface GatewayConfig {
  port: number;
  nodeEnv: string;
  /** Fixed upstream; never derived from a request (SSRF, plan section 3). */
  activityServiceUrl: URL;
  /** Fixed, used only for the aggregated `GET /api/health`; nothing is routed to it (plan section 3). */
  verificationServiceUrl: URL;
  signingKey: string;
  rateLimit: RateLimitConfig;
  /** Content-Length cap for POST /api/activities (FR-021 limits + multipart overhead). */
  maxBodyBytes: number;
  /** How long the upstream may take to answer (UPSTREAM_TIMEOUT_MS) -> 504 `service.timeout`. */
  upstreamTimeoutMs: number;
  /** Idle time allowed on the client socket (REQUEST_TIMEOUT_MS), e.g. a stalled upload. */
  requestTimeoutMs: number;
  /** Exact browser origins allowed by CORS (CORS_ALLOWED_ORIGINS); empty = CORS off. */
  corsAllowedOrigins: readonly string[];
  /** CA for the HTTPS upstream (T13, NFR-005); undefined = platform trust store. */
  upstreamCa?: Buffer;
}

export class GatewayConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid gateway configuration: ${problems.join('; ')}`);
    this.name = 'GatewayConfigError';
  }
}

const MULTIPART_OVERHEAD_BYTES = 1024 * 1024;

const intVar = (env: Env, name: string, def: number, min: number, max: number, problems: string[]): number => {
  const raw = (env[name] ?? '').trim();
  if (raw === '') return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    problems.push(`${name} must be an integer between ${min} and ${max}`);
    return def;
  }
  return n;
};

/**
 * Validated gateway settings (plan sections 3.1, 5, 5.1). Rate-limit numbers are configuration only; the defaults are
 * the engineering defaults of plan 3.1 (Q-F8 stays open). Messages carry variable names, never values.
 */
export function loadGatewayConfig(env: Env, read: (path: string) => Buffer = (p) => readFileSync(p)): GatewayConfig {
  const problems: string[] = [];
  const production = (env['NODE_ENV'] ?? '').trim().toLowerCase() === 'production';

  const upstream = (name: string): URL => {
    let url = new URL('http://invalid.invalid');
    const raw = (env[name] ?? '').trim();
    if (!raw) problems.push(`${name} is required`);
    else {
      try {
        url = new URL(raw);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') problems.push(`${name} must be an http(s) URL`);
        else if (production && url.protocol !== 'https:')
          problems.push(`${name} must be https in production (NFR-005)`);
      } catch {
        problems.push(`${name} must be a valid URL`);
      }
    }
    return url;
  };
  const activityServiceUrl = upstream('ACTIVITY_SERVICE_URL');
  const verificationServiceUrl = upstream('VERIFICATION_SERVICE_URL');

  let signingKey = '';
  try {
    signingKey = parseSigningKey(env['GATEWAY_SIGNING_KEY']);
  } catch (e) {
    if (e instanceof SigningConfigError) problems.push(e.message.replace(/\.$/, ''));
    else throw e;
  }

  const flag = (env['RATE_LIMIT_ENABLED'] ?? '').trim().toLowerCase();
  if (flag !== '' && flag !== 'true' && flag !== 'false') problems.push('RATE_LIMIT_ENABLED must be "true" or "false"');
  if (production && flag === 'false') problems.push('RATE_LIMIT_ENABLED must not be "false" in production (NFR-033)');
  const rateLimit: RateLimitConfig = {
    enabled: flag !== 'false',
    participantPerMin: intVar(env, 'RATE_LIMIT_PARTICIPANT_PER_MIN', 120, 1, 1_000_000, problems),
    submitPerMin: intVar(env, 'RATE_LIMIT_SUBMIT_PER_MIN', 20, 1, 1_000_000, problems),
    anonIpPerMin: intVar(env, 'RATE_LIMIT_ANON_IP_PER_MIN', 3000, 1, 10_000_000, problems),
  };

  let upstreamCa: Buffer | undefined;
  const caPath = (env['TLS_CA_FILE'] ?? '').trim();
  if (caPath) {
    try {
      upstreamCa = read(caPath);
      if (upstreamCa.length === 0) problems.push('TLS_CA_FILE points to an empty file');
    } catch {
      problems.push('TLS_CA_FILE points to a file that cannot be read');
    }
  }

  const corsAllowedOrigins = parseCorsOrigins(env['CORS_ALLOWED_ORIGINS'], production, problems);
  const upstreamTimeoutMs = intVar(env, 'UPSTREAM_TIMEOUT_MS', 30_000, 100, 600_000, problems);
  const requestTimeoutMs = intVar(env, 'REQUEST_TIMEOUT_MS', 120_000, 1000, 3_600_000, problems);
  const port = intVar(env, 'PORT', 3000, 1, 65535, problems);
  const limits = uploadLimits({
    UPLOAD_MAX_FILE_MB: env['UPLOAD_MAX_FILE_MB'],
    UPLOAD_MAX_FILES: env['UPLOAD_MAX_FILES'],
  });
  if (problems.length) throw new GatewayConfigError(problems);
  return {
    port,
    nodeEnv: env['NODE_ENV'] ?? '',
    activityServiceUrl,
    verificationServiceUrl,
    signingKey,
    rateLimit,
    corsAllowedOrigins,
    upstreamTimeoutMs,
    requestTimeoutMs,
    maxBodyBytes: limits.fileSize * limits.files + MULTIPART_OVERHEAD_BYTES,
    ...(upstreamCa ? { upstreamCa } : {}),
  };
}
