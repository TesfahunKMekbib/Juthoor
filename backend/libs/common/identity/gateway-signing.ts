import { createHmac, timingSafeEqual } from 'node:crypto';
import { isLowEntropyKey } from '../internal/key-strength.js';

/**
 * Gateway-signed identity (plan arch-microservices sections 3 and 7, ADR-0013). The gateway resolves the participant
 * and signs `participantId|requestId|timestamp|METHOD|route` with HMAC-SHA256 (GATEWAY_SIGNING_KEY), so a captured
 * signature is useless for another method or route; services verify it. Pure apart from the injectable clock.
 * Errors and logs never contain the key or the signature.
 */
export const PARTICIPANT_HEADER = 'x-juthoor-participant';
export const TIMESTAMP_HEADER = 'x-juthoor-timestamp';
export const SIGNATURE_HEADER = 'x-juthoor-signature';
export const REQUEST_ID_HEADER = 'x-request-id';

export const MAX_SKEW_MS = 60_000;
export const MIN_SIGNING_KEY_LENGTH = 32;
/** Participant ids are ObjectIds and request ids are UUIDs; anything else cannot be a gateway identity (no `|` injection). */
const PARTICIPANT_ID = /^[0-9a-f]{24}$/;
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class SigningConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SigningConfigError';
  }
}

/** GATEWAY_SIGNING_KEY: at least 32 characters and not guessable (same rule as INTERNAL_SERVICE_KEY); never echoed. */
export function parseSigningKey(raw: string | undefined): string {
  const key = (raw ?? '').trim();
  if (key.length < MIN_SIGNING_KEY_LENGTH) {
    throw new SigningConfigError(`GATEWAY_SIGNING_KEY must be at least ${MIN_SIGNING_KEY_LENGTH} characters.`);
  }
  if (isLowEntropyKey(key)) throw new SigningConfigError('GATEWAY_SIGNING_KEY is too predictable; use a random value.');
  return key;
}

/** What a signature is bound to besides the identity: the HTTP method and the matched route template. */
export interface RequestBinding {
  method: string;
  route: string;
}

const mac = (key: string, participantId: string, requestId: string, timestamp: string, b: RequestBinding): string =>
  createHmac('sha256', key)
    .update(`${participantId}|${requestId}|${timestamp}|${b.method.toUpperCase()}|${b.route}`)
    .digest('hex');

export interface SignedIdentity {
  participantId: string;
  requestId: string;
  timestamp: string;
  signature: string;
}

export function signIdentity(
  key: string,
  participantId: string,
  requestId: string,
  binding: RequestBinding,
  now: number = Date.now(),
): SignedIdentity {
  const timestamp = String(now);
  return { participantId, requestId, timestamp, signature: mac(key, participantId, requestId, timestamp, binding) };
}

export type VerifyFailure = 'missing' | 'malformed' | 'expired' | 'badSignature';
export type VerifyResult =
  { ok: true; participantId: string; requestId: string; signature: string } | { ok: false; reason: VerifyFailure };

const one = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** Checks presence, shape, the HMAC (constant time, bound to method + route) and the 60 s skew. Replay: `ReplayGuard`. */
export function verifyIdentity(
  key: string,
  headers: Readonly<Record<string, unknown>> | undefined,
  binding: RequestBinding,
  now: number = Date.now(),
  skewMs: number = MAX_SKEW_MS,
): VerifyResult {
  const participantId = one(headers?.[PARTICIPANT_HEADER]);
  const requestId = one(headers?.[REQUEST_ID_HEADER]);
  const timestamp = one(headers?.[TIMESTAMP_HEADER]);
  const signature = one(headers?.[SIGNATURE_HEADER]);
  if (!participantId || !requestId || !timestamp || !signature) return { ok: false, reason: 'missing' };
  if (
    !PARTICIPANT_ID.test(participantId) ||
    !REQUEST_ID.test(requestId) ||
    !/^\d{1,16}$/.test(timestamp) ||
    !/^[0-9a-f]{64}$/.test(signature)
  ) {
    return { ok: false, reason: 'malformed' };
  }
  const expected = Buffer.from(mac(key, participantId, requestId, timestamp, binding), 'hex');
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return { ok: false, reason: 'badSignature' };
  if (Math.abs(now - Number(timestamp)) > skewMs) return { ok: false, reason: 'expired' };
  return { ok: true, participantId, requestId, signature };
}

/**
 * Replay window sizing: 120 s of requests (twice the skew) from 1,000 concurrent participants (NFR-027) at the
 * configured per-participant rate. `GATEWAY_REPLAY_CAPACITY` overrides it. In-memory, per service instance.
 */
export function parseReplayCapacity(env: Readonly<Record<string, string | undefined>>): number {
  const raw = (env['GATEWAY_REPLAY_CAPACITY'] ?? '').trim();
  if (raw !== '') {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 100_000_000) {
      throw new SigningConfigError('GATEWAY_REPLAY_CAPACITY must be an integer between 1 and 100000000.');
    }
    return n;
  }
  const perMin = Number((env['RATE_LIMIT_PARTICIPANT_PER_MIN'] ?? '').trim());
  const rate = Number.isInteger(perMin) && perMin > 0 ? perMin : 120;
  return Math.ceil((rate / 60) * 120 * 1000);
}

/**
 * Remembers accepted signatures until they can no longer pass the skew check, so a captured header set cannot be
 * replayed inside the window. Fails closed when full (and calls `onFull`, so operators see it).
 */
export class ReplayGuard {
  private readonly seen = new Map<string, number>();

  constructor(
    private readonly ttlMs: number = MAX_SKEW_MS * 2,
    private readonly maxEntries: number = 240_000,
    private readonly onFull: () => void = () => undefined,
  ) {}

  /** True the first time a signature is offered, false on every repeat. */
  firstUse(signature: string, now: number = Date.now()): boolean {
    for (const [sig, expiresAt] of this.seen) {
      if (expiresAt > now) break; // insertion order = expiry order
      this.seen.delete(sig);
    }
    if (this.seen.has(signature)) return false;
    if (this.seen.size >= this.maxEntries) {
      this.onFull();
      return false;
    }
    this.seen.set(signature, now + this.ttlMs);
    return true;
  }
}
