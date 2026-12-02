import { isLowEntropyKey } from './key-strength.js';
import { MIN_SERVICE_KEY_LENGTH } from './service-key.guard.js';

type Env = Readonly<Record<string, string | undefined>>;

export class InternalConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InternalConfigError';
  }
}

const isProduction = (env: Env) => (env['NODE_ENV'] ?? '').trim().toLowerCase() === 'production';

/**
 * INTERNAL_SERVICE_KEY (plan section 7): required by activity-service (verifies it) and verification-service (sends
 * it), in every environment. Separate processes cannot share a generated key, so there is no fallback. It must be
 * at least 32 characters and not guessable; the message never contains the value.
 */
export function resolveInternalServiceKey(env: Env): string {
  const key = (env['INTERNAL_SERVICE_KEY'] ?? '').trim();
  if (!key) throw new InternalConfigError('INTERNAL_SERVICE_KEY is required.');
  if (key.length < MIN_SERVICE_KEY_LENGTH) {
    throw new InternalConfigError(`INTERNAL_SERVICE_KEY must be at least ${MIN_SERVICE_KEY_LENGTH} characters.`);
  }
  if (isLowEntropyKey(key)) {
    throw new InternalConfigError('INTERNAL_SERVICE_KEY is too predictable; use a random value.');
  }
  return key;
}

/**
 * ACTIVITY_SERVICE_URL for verification-service: required (it calls the internal API of the separate activity-service).
 * http or https is accepted; production requires https (NFR-005). Trailing slashes are removed.
 */
export function resolveActivityServiceUrl(env: Env): string {
  const raw = (env['ACTIVITY_SERVICE_URL'] ?? '').trim();
  if (!raw) throw new InternalConfigError('ACTIVITY_SERVICE_URL is required.');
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
