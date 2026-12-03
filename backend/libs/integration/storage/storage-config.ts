import { readFileSync } from 'node:fs';
import type { Env } from '../../common/tls/index.js';

/**
 * Photo storage configuration (NFR-023, ADR-0013, plan arch-microservices sections 5 and 5.1).
 * Pure apart from the injectable file reader. Messages name variables only: never values, paths or secrets.
 */
export const STORAGE_PROVIDERS = ['gridfs', 's3'] as const;
export type StorageProviderName = (typeof STORAGE_PROVIDERS)[number];

export class StorageConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageConfigError';
  }
}

export interface S3StorageConfig {
  provider: 's3';
  endpoint: string;
  region: string;
  bucket: string;
  /** Never log or echo. */
  accessKeyId: string;
  /** Never log or echo. */
  secretAccessKey: string;
  forcePathStyle: boolean;
  /** Upper bound for one stored/read object, in bytes. */
  maxObjectBytes: number;
  connectTimeoutMs: number;
  requestTimeoutMs: number;
  /** Total attempts per request (SDK retry), bounded. */
  maxAttempts: number;
  /**
   * PEM CA bundle for an https endpoint (TLS_CA_FILE). When set it REPLACES the system trust store for
   * storage too (the agent trusts only this CA); undefined means the system trust store.
   */
  ca?: Buffer;
}
export type StorageConfig = { provider: 'gridfs' } | S3StorageConfig;

const DEFAULT_MAX_OBJECT_BYTES = 20 * 1024 * 1024;
const BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

function bool(env: Env, name: string, fallback: boolean): boolean {
  const v = (env[name] ?? '').trim().toLowerCase();
  if (v === '') return fallback;
  if (v === 'true') return true;
  if (v === 'false') return false;
  throw new StorageConfigError(`${name} must be "true" or "false"`);
}

function intIn(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = (env[name] ?? '').trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new StorageConfigError(`${name} must be an integer between ${min} and ${max}`);
  }
  return n;
}

function required(env: Env, name: string): string {
  const v = (env[name] ?? '').trim();
  if (!v) throw new StorageConfigError(`STORAGE_PROVIDER=s3 requires ${name}`);
  return v;
}

/** Parses and validates STORAGE_* at boot. Fails closed: plain http is refused in production. */
export function parseStorageConfig(env: Env, read: (path: string) => Buffer = (p) => readFileSync(p)): StorageConfig {
  const provider = (env['STORAGE_PROVIDER'] ?? '').trim() || 'gridfs';
  if (!(STORAGE_PROVIDERS as readonly string[]).includes(provider)) {
    throw new StorageConfigError(`STORAGE_PROVIDER must be one of ${STORAGE_PROVIDERS.join(' | ')}`);
  }
  if (provider === 'gridfs') return { provider: 'gridfs' };

  const rawEndpoint = required(env, 'STORAGE_ENDPOINT');
  let url: URL;
  try {
    url = new URL(rawEndpoint);
  } catch {
    throw new StorageConfigError('STORAGE_ENDPOINT must be an absolute http(s) URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new StorageConfigError('STORAGE_ENDPOINT must use https or http');
  }
  if (url.username || url.password) {
    throw new StorageConfigError('STORAGE_ENDPOINT must not embed credentials (use STORAGE_ACCESS_KEY_ID/SECRET)');
  }
  // Same rule as libs/common/tls/tls-config.ts: production or TLS_REQUIRED=true forbids plaintext.
  const flag = (env['TLS_REQUIRED'] ?? '').trim().toLowerCase();
  if (flag !== '' && flag !== 'true' && flag !== 'false') {
    throw new StorageConfigError('TLS_REQUIRED must be "true" or "false"');
  }
  const production = (env['NODE_ENV'] ?? '').trim().toLowerCase() === 'production';
  if ((production || flag === 'true') && url.protocol !== 'https:') {
    throw new StorageConfigError('STORAGE_ENDPOINT must be https in production or when TLS_REQUIRED=true (NFR-005)');
  }

  const bucket = required(env, 'STORAGE_BUCKET');
  if (!BUCKET_RE.test(bucket)) throw new StorageConfigError('STORAGE_BUCKET is not a valid bucket name');

  const maxObjectBytes = intIn(env, 'STORAGE_MAX_OBJECT_BYTES', DEFAULT_MAX_OBJECT_BYTES, 1, 100 * 1024 * 1024);
  const connectTimeoutMs = intIn(env, 'STORAGE_CONNECT_TIMEOUT_MS', 3000, 100, 60_000);
  const requestTimeoutMs = intIn(env, 'STORAGE_REQUEST_TIMEOUT_MS', 20_000, 100, 300_000);

  let ca: Buffer | undefined;
  const caPath = (env['TLS_CA_FILE'] ?? '').trim();
  if (caPath && url.protocol === 'https:') {
    try {
      ca = read(caPath);
    } catch {
      throw new StorageConfigError('TLS_CA_FILE points to a file that cannot be read');
    }
    if (ca.length === 0) throw new StorageConfigError('TLS_CA_FILE points to an empty file');
  }

  return {
    provider: 's3',
    endpoint: url.toString().replace(/\/$/, ''),
    region: (env['STORAGE_REGION'] ?? '').trim() || 'us-east-1',
    bucket,
    accessKeyId: required(env, 'STORAGE_ACCESS_KEY_ID'),
    secretAccessKey: required(env, 'STORAGE_SECRET_ACCESS_KEY'),
    forcePathStyle: bool(env, 'STORAGE_FORCE_PATH_STYLE', false),
    maxObjectBytes,
    connectTimeoutMs,
    requestTimeoutMs,
    maxAttempts: 3,
    ...(ca ? { ca } : {}),
  };
}
