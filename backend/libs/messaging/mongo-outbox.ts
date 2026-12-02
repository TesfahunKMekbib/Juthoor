import { Model, Types, type QueryFilter } from 'mongoose';
import type { EventEnvelope } from '../contracts/index.js';
import type { OutboxEntry, OutboxStore } from './outbox.js';
import type { OutboxEntryRecord } from './outbox-entry.schema.js';

/** A document that carries an embedded outbox array. */
export interface OutboxOwner {
  outbox?: OutboxEntryRecord[];
}

/** Envelope -> stored entry. Pure; `createdAt` comes from the envelope so no clock is needed. */
export function toOutboxRecord(envelope: EventEnvelope): OutboxEntryRecord {
  return {
    eventId: envelope.eventId,
    type: envelope.type,
    producer: envelope.producer,
    occurredAt: envelope.occurredAt,
    payload: envelope.payload,
    createdAt: new Date(envelope.occurredAt),
    publishedAt: null,
    lockedUntil: null,
  };
}

/** Stored entry -> envelope for the relay. `activityId` is the owner's activity id (partition and idempotency key). */
export function toEnvelope(activityId: string, r: OutboxEntryRecord): EventEnvelope {
  return {
    eventId: r.eventId,
    type: r.type,
    version: 1,
    occurredAt: r.occurredAt,
    activityId,
    producer: r.producer,
    payload: r.payload,
  } as EventEnvelope;
}

/** An entry the relay may take now: not published and not leased by another relay. Pure. */
export function isDue(r: OutboxEntryRecord, now: Date): boolean {
  return r.publishedAt == null && !(r.lockedUntil && r.lockedUntil.getTime() >= now.getTime());
}

export interface MongoOutboxOptions {
  /** Field holding the activity id: `_id` on activities, `activityId` on verification jobs. */
  ownerField: '_id' | 'activityId';
  /** How long a relay instance holds an entry it took; a failed publish is retried after this. */
  lockMs: number;
  now?: () => Date;
}

/**
 * Outbox adapter over an embedded `outbox` array (plan section 2). Entries are written by the owner in its own
 * single-document update; this class only reads and marks them. `findPending` leases the entries it returns, so
 * several instances polling the same collection do not publish the same entry together (at-least-once remains:
 * a lease expiry or a crash before `markSent` republishes, and consumers are idempotent).
 */
export class MongoOutboxStore implements OutboxStore {
  private readonly now: () => Date;

  constructor(
    private readonly model: Model<OutboxOwner>,
    private readonly options: MongoOutboxOptions,
  ) {
    this.now = options.now ?? (() => new Date());
  }

  async findPending(limit: number): Promise<OutboxEntry[]> {
    const out: OutboxEntry[] = [];
    while (out.length < limit) {
      const now = this.now();
      const free = { $not: { $gte: now } };
      const doc = await this.model
        .findOneAndUpdate(
          {
            'outbox.publishedAt': { $type: 'null' },
            outbox: { $elemMatch: { publishedAt: null, lockedUntil: free } },
          } as QueryFilter<OutboxOwner>,
          { $set: { 'outbox.$[e].lockedUntil': new Date(now.getTime() + this.options.lockMs) } },
          {
            arrayFilters: [{ 'e.publishedAt': null, 'e.lockedUntil': free }],
            returnDocument: 'before',
            sort: { _id: 1 },
            timestamps: false,
          },
        )
        .lean<Record<string, unknown> & OutboxOwner>();
      if (!doc) break;
      const ownerId = String(doc[this.options.ownerField]);
      for (const r of doc.outbox ?? []) {
        if (isDue(r, now)) out.push({ ownerId, envelope: toEnvelope(ownerId, r) });
      }
    }
    return out;
  }

  async markSent(ownerId: string, eventId: string, at: Date): Promise<void> {
    if (!Types.ObjectId.isValid(ownerId)) return;
    await this.model.updateOne(
      { [this.options.ownerField]: new Types.ObjectId(ownerId), 'outbox.eventId': eventId } as QueryFilter<OutboxOwner>,
      { $set: { 'outbox.$[e].publishedAt': at, 'outbox.$[e].lockedUntil': null } },
      { arrayFilters: [{ 'e.eventId': eventId, 'e.publishedAt': null }], timestamps: false },
    );
  }
}
