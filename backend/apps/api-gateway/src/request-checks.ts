/** Coarse request validation at the edge (plan section 3). Pure; domain validation stays in activity-service. */
export interface Rejection {
  status: number;
  code: string;
  message: string;
}

const MAX_KEY_LENGTH = 100;

export const TOO_LARGE: Rejection = { status: 413, code: 'upload.tooLarge', message: 'The upload is too large.' };

/**
 * `Content-Length` above the cap is 413 `upload.tooLarge` (FR-021 limits). Any digit string is compared numerically
 * (leading zeros and absurdly long values included). A missing length (chunked) is capped while streaming instead.
 */
export function checkContentLength(raw: unknown, maxBytes: number): Rejection | null {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return null;
  return Number(raw) <= maxBytes ? null : TOO_LARGE;
}

/** True when the body has no declared length (chunked), so the streaming byte cap must apply. */
export const hasNoContentLength = (raw: unknown): boolean => raw === undefined;

/** Same codes the service uses: `request.idempotencyKeyMissing`, `request.malformed` (FR-015). */
export function checkIdempotencyKey(raw: unknown): Rejection | null {
  const key = typeof raw === 'string' ? raw.trim() : '';
  if (!key) {
    return { status: 400, code: 'request.idempotencyKeyMissing', message: 'The Idempotency-Key header is required.' };
  }
  if (key.length > MAX_KEY_LENGTH) {
    return { status: 400, code: 'request.malformed', message: 'The Idempotency-Key header is too long.' };
  }
  return null;
}
