import {
  DECISION_STATUSES,
  EVENT_TYPES,
  EVENT_VERSION,
  PRODUCERS,
  type EventPayloads,
  type EventType,
  type Producer,
} from './events.js';

/**
 * Versioned envelope around every event. `activityId` is the idempotency key and partition key
 * (FR-015, FR-028, FR-054); `eventId` identifies one logical event so retries are recognisable.
 */
export interface EventEnvelope<K extends EventType = EventType> {
  eventId: string;
  type: K;
  version: typeof EVENT_VERSION;
  occurredAt: string;
  activityId: string;
  producer: Producer;
  payload: EventPayloads[K];
}

export interface EnvelopeOptions {
  now?: Date;
  /** Extra eventId part for events that may legitimately repeat per activity (e.g. a retry attempt). */
  eventIdSuffix?: string | number;
}

export function createEnvelope<K extends EventType>(
  type: K,
  activityId: string,
  producer: Producer,
  payload: EventPayloads[K],
  options: EnvelopeOptions = {},
): EventEnvelope<K> {
  if (type === 'VerificationDeferred' && options.eventIdSuffix === undefined) {
    // Each retry attempt is its own event; without the attempt in the eventId, retries would share one id.
    throw new Error('VerificationDeferred requires eventIdSuffix (the attempt number)');
  }
  const suffix = options.eventIdSuffix === undefined ? '' : `:${options.eventIdSuffix}`;
  return {
    eventId: `${type}:${activityId}${suffix}`,
    type,
    version: EVENT_VERSION,
    occurredAt: (options.now ?? new Date()).toISOString(),
    activityId,
    producer,
    payload,
  };
}

type FieldKind = 'userId' | 'code' | 'nullableCode' | 'iso' | 'int' | 'status' | 'amount' | 'nullableAmount';

/** Exact allow-list per type: an unknown key (e.g. emirate, description) is rejected (NFR-004, NFR-007). */
const PAYLOAD_FIELDS: Record<EventType, Record<string, FieldKind>> = {
  ActivitySubmitted: { userId: 'userId', activityTypeCode: 'code', category: 'code', submittedAt: 'iso' },
  VerificationDecided: { status: 'status', reasonCode: 'nullableCode', decidedAt: 'iso' },
  VerificationDeferred: { reasonCode: 'code', attempt: 'int' },
  ActivityDecided: { userId: 'userId', status: 'status', reasonCode: 'nullableCode', decidedAt: 'iso' },
  ActivityAccepted: {
    userId: 'userId',
    activityTypeCode: 'code',
    category: 'code',
    amount: 'nullableAmount',
    doneAt: 'iso',
  },
};

/** Who may publish each type: a message claiming another producer is rejected (spoofing, NFR-033). */
const PRODUCER_OF: Record<EventType, Producer> = {
  ActivitySubmitted: 'activity-service',
  ActivityDecided: 'activity-service',
  ActivityAccepted: 'activity-service',
  VerificationDecided: 'verification-service',
  VerificationDeferred: 'verification-service',
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNonEmpty = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
/** Real user ids are 24-hex ObjectIds; codes are short identifiers (seed codes, units, reason codes). */
const USER_ID = /^[a-f0-9]{24}$/;
const CODE = /^[a-z0-9_.-]{1,64}$/i;
const isCode = (v: unknown): v is string => typeof v === 'string' && CODE.test(v);
const isIso = (v: unknown): boolean => typeof v === 'string' && !Number.isNaN(Date.parse(v));

function fieldOk(kind: FieldKind, v: unknown): boolean {
  switch (kind) {
    case 'userId':
      return typeof v === 'string' && USER_ID.test(v);
    case 'code':
      return isCode(v);
    case 'nullableCode':
      return v === null || isCode(v);
    case 'iso':
      return isIso(v);
    case 'int':
      return Number.isInteger(v);
    case 'status':
      return (DECISION_STATUSES as readonly unknown[]).includes(v);
    case 'nullableAmount':
      return v === null || fieldOk('amount', v);
    case 'amount':
      return (
        isRecord(v) &&
        Object.keys(v).length === 2 &&
        typeof v['value'] === 'number' &&
        Number.isFinite(v['value']) &&
        isCode(v['unit'])
      );
  }
}

export type EnvelopeValidation = { ok: true; envelope: EventEnvelope } | { ok: false; errors: string[] };

/** Validates an untrusted value (e.g. a decoded broker message). Error texts never echo field values. */
export function validateEnvelope(value: unknown): EnvelopeValidation {
  if (!isRecord(value)) return { ok: false, errors: ['envelope must be an object'] };
  const errors: string[] = [];
  if (!isNonEmpty(value['eventId'])) errors.push('eventId must be a non-empty string');
  if (value['version'] !== EVENT_VERSION) errors.push(`version must be ${EVENT_VERSION}`);
  if (!isIso(value['occurredAt'])) errors.push('occurredAt must be an ISO date');
  if (!isNonEmpty(value['activityId'])) errors.push('activityId must be a non-empty string');
  if (!(PRODUCERS as readonly unknown[]).includes(value['producer'])) errors.push('producer is not known');
  const type = value['type'];
  if (!(EVENT_TYPES as readonly unknown[]).includes(type)) {
    errors.push('type is not known');
    return { ok: false, errors };
  }
  if (value['producer'] !== PRODUCER_OF[type as EventType]) errors.push('producer is not allowed for this type');
  const fields = PAYLOAD_FIELDS[type as EventType];
  const payload = value['payload'];
  if (!isRecord(payload)) {
    errors.push('payload must be an object');
  } else {
    // Never echo attacker-chosen key names: only the count of unexpected fields.
    const unknown = Object.keys(payload).filter((key) => !(key in fields)).length;
    if (unknown > 0) errors.push(`payload has ${unknown} field(s) that are not allowed`);
    for (const [key, kind] of Object.entries(fields)) {
      if (!fieldOk(kind, payload[key])) errors.push(`payload.${key} is invalid`);
    }
  }
  if (
    type === 'VerificationDeferred' &&
    isRecord(payload) &&
    value['eventId'] !== `VerificationDeferred:${String(value['activityId'])}:${String(payload['attempt'])}`
  ) {
    errors.push('eventId must end with the attempt for VerificationDeferred');
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, envelope: value as unknown as EventEnvelope };
}
