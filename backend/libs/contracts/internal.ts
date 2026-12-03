/**
 * Internal REST contract between verification-service and activity-service (arch-microservices plan section 2,
 * step 3; ADR-0013). Served only on `/internal/v1/**` behind the service key, never through the gateway.
 * No user id, coordinates or area: the emirate is the only location field (NFR-004, NFR-007).
 */

/**
 * Version of the deterministic submission rules, recorded with every decision (FR-018, FR-054).
 * rules-3: optional quantity + unit allowlist for OTHER; rules-2: manual emirate only (FR-020 deferred).
 * Shared so verification-service audits the version activity-service applied without importing it.
 */
export const RULES_VERSION = 'rules-3';

/** Statuses from which verification may still decide (ADR-0005, FR-028). */
export const WAITING_STATUSES = ['submitted', 'pending_technical_processing'] as const;

export interface VerificationSubjectPhotoRef {
  id: string;
  kind: string;
  mimeType: string;
}

/** Type snapshot the agent needs, so verification never reads the activity type collection. */
export interface VerificationSubjectType {
  code: string;
  category: string;
  descriptionEn: string;
  neededKinds: string[];
}

/** Response of `GET /internal/v1/activities/:id/verification-subject` (FR-024, FR-025, FR-028). */
export interface VerificationSubjectDto {
  id: string;
  status: string;
  description: string;
  /** ISO-8601 instant. */
  doneAt: string;
  answers: Record<string, string | number>;
  amount: { value: number; unit: string } | null;
  emirate: string;
  photos: VerificationSubjectPhotoRef[];
  type: VerificationSubjectType;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';

/** Validates an untrusted response body; returns null when it is not a well-formed subject. */
export function parseVerificationSubject(value: unknown): VerificationSubjectDto | null {
  if (!isRecord(value)) return null;
  const { id, status, description, doneAt, answers, amount, emirate, photos, type } = value;
  if (![id, status, description, doneAt, emirate].every(isStr)) return null;
  if (Number.isNaN(Date.parse(doneAt as string))) return null;
  if (
    !isRecord(answers) ||
    !Object.values(answers).every((v) => isStr(v) || (typeof v === 'number' && Number.isFinite(v)))
  ) {
    return null;
  }
  if (amount !== null && !(isRecord(amount) && typeof amount['value'] === 'number' && isStr(amount['unit'])))
    return null;
  if (!Array.isArray(photos)) return null;
  const photosOk = photos.every((p) => isRecord(p) && isStr(p['id']) && isStr(p['kind']) && isStr(p['mimeType']));
  if (!photosOk) return null;
  if (!isRecord(type) || !isStr(type['code']) || !isStr(type['category']) || !isStr(type['descriptionEn'])) return null;
  if (!Array.isArray(type['neededKinds']) || !type['neededKinds'].every(isStr)) return null;
  const a = amount as { value: number; unit: string } | null;
  return {
    id: id as string,
    status: status as string,
    description: description as string,
    doneAt: doneAt as string,
    answers: answers as Record<string, string | number>,
    amount: a ? { value: a.value, unit: a.unit } : null,
    emirate: emirate as string,
    photos: (photos as VerificationSubjectPhotoRef[]).map((p) => ({ id: p.id, kind: p.kind, mimeType: p.mimeType })),
    type: {
      code: type['code'] as string,
      category: type['category'] as string,
      descriptionEn: type['descriptionEn'] as string,
      neededKinds: [...(type['neededKinds'] as string[])],
    },
  };
}

/** Header carrying the shared service key on internal calls. */
export const SERVICE_KEY_HEADER = 'x-juthoor-service-key';
