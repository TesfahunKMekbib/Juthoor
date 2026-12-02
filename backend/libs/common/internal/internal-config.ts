import { randomBytes } from 'node:crypto';
import { MIN_SERVICE_KEY_LENGTH } from './service-key.guard.js';

type Env = Readonly<Record<string, string | undefined>>;

export class InternalConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InternalConfigError';
  }
}

const isProduction = (env: Env) => (env['NODE_ENV'] ?? '').trim().toLowerCase() === 'production';
const MIN_DISTINCT_KEY_CHARS = 10;
let ephemeralKey: string | undefined;

/**
 * INTERNAL_SERVICE_KEY (plan section 7). A set key must be >= 32 chars (a weak key is never silently replaced).
 * When unset (in any environment, production included) one random key per process is used, shared by the services of
 * the transitional single process: nothing outside the process can know it, so it cannot be used from outside. Once ACTIVITY_SERVICE_URL points
 * at a separate service in production, an explicit key is required. T8 makes it required for every service.
 */
export function resolveInternalServiceKey(env: Env): string {
  const key = (env['INTERNAL_SERVICE_KEY'] ?? '').trim();
  if (key) {
    if (key.length < MIN_SERVICE_KEY_LENGTH) {
      throw new InternalConfigError(`INTERNAL_SERVICE_KEY must be at least ${MIN_SERVICE_KEY_LENGTH} characters.`);
    }
    // A guessable key (one repeated character, a few distinct characters) is no secret at all.
    if (new Set(key).size < MIN_DISTINCT_KEY_CHARS) {
      throw new InternalConfigError('INTERNAL_SERVICE_KEY is too predictable; use a random value.');
    }
    return key;
  }
  if (isProduction(env) && (env['ACTIVITY_SERVICE_URL'] ?? '').trim()) {
    throw new InternalConfigError('INTERNAL_SERVICE_KEY is required when ACTIVITY_SERVICE_URL is set in production.');
  }
  ephemeralKey ??= randomBytes(32).toString('hex');
  return ephemeralKey;
}

/**
 * ACTIVITY_SERVICE_URL for verification-service. Returns null when unset, in every environment: the caller then uses
 * its own loopback address (transitional single process, until T8 splits the processes; the caller warns in production). When set, http or https is accepted and
 * production requires https (NFR-005).
 */
export function resolveActivityServiceUrl(env: Env): string | null {
  const raw = (env['ACTIVITY_SERVICE_URL'] ?? '').trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new InternalConfigError('ACTIVITY_SERVICE_URL must be a valid URL.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new InternalConfigError('ACTIVITY_SERVICE_URL must use http or https.');
  }
  if (isProduction(env) && url.protocol !== 'https:') {
    throw new InternalConfigError('ACTIVITY_SERVICE_URL must use https in production (NFR-005).');
  }
  return raw.replace(/\/+$/, '');
}
