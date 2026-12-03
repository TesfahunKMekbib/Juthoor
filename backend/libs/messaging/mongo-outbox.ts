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
    version: envelope.version,
    producer: envelope.producer,
    occurredAt: envelope.occurredAt,
    payload: envelope.payload,
    createdAt: new Date(envelope.occurredAt),
    attempts: 0,
    failedAt: null,
    publishedAt: null,
    lockedUntil: null,
  };
}

/** Stored entry -> envelope for the relay. `activityId` is the owner's activity id (partition and idempotency key). */
export function toEnvelope(activityId: string, r: OutboxEntryRecord): EventEnvelope {
  return {
    eventId: r.eventId,
    type: r.type,
    version: r.version ?? 1,
    occurredAt: r.occurredAt,
    activityId,
    producer: r.producer,
    payload: r.payload,
  } as EventEnvelope;
}

/** An entry the relay may take now: not published and not leased by another relay. Pure. */
export function isDue(r: OutboxEntryRecord, now: Date): boolean {
  return r.publishedAt == null && r.failedAt == null && !(r.lockedUntil && r.lockedUntil.getTime() >= now.getTime());
}

/** The exact query `findPending` runs (shared with tests): unpublished, not parked, not leased by another relay. */
export function pendingFilter(now: Date): Record<string, unknown> {
  return {
    'outbox.publishedAt': { $type: 'null' },
    outbox: { $elemMatch: { publishedAt: null, failedAt: null, lockedUntil: { $not: { $gte: now } } } },
  };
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
          pendingFilter(now) as QueryFilter<OutboxOwner>,
          { $set: { 'outbox.$[e].lockedUntil': new Date(now.getTime() + this.options.lockMs) } },
          {
            arrayFilters: [{ 'e.publishedAt': null, 'e.failedAt': null, 'e.lockedUntil': free }],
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

  /** Counts a failed publish and parks the entry once `attempts` reaches `maxAttempts`; true when parked now. */
  async recordFailure(ownerId: string, eventId: string, maxAttempts: number, at: Date): Promise<boolean> {
    if (!Types.ObjectId.isValid(ownerId)) return false;
    const owner = { [this.options.ownerField]: new Types.ObjectId(ownerId) } as QueryFilter<OutboxOwner>;
    await this.model.updateOne(
      { ...owner, 'outbox.eventId': eventId } as QueryFilter<OutboxOwner>,
      { $inc: { 'outbox.$[e].attempts': 1 }, $set: { 'outbox.$[e].lockedUntil': null } },
      { arrayFilters: [{ 'e.eventId': eventId, 'e.publishedAt': null, 'e.failedAt': null }], timestamps: false },
    );
    const parked = await this.model.updateOne(
      { ...owner, 'outbox.eventId': eventId } as QueryFilter<OutboxOwner>,
      { $set: { 'outbox.$[e].failedAt': at } },
      {
        arrayFilters: [
          { 'e.eventId': eventId, 'e.publishedAt': null, 'e.failedAt': null, 'e.attempts': { $gte: maxAttempts } },
        ],
        timestamps: false,
      },
    );
    return parked.modifiedCount > 0;
  }

  /** Removes published entries older than `olderThan` from every document (NFR-004 data minimisation). */
  async purgePublished(olderThan: Date): Promise<number> {
    const res = await this.model.updateMany(
      { 'outbox.publishedAt': { $lt: olderThan } } as QueryFilter<OutboxOwner>,
      { $pull: { outbox: { publishedAt: { $lt: olderThan } } } },
      { timestamps: false },
    );
    return res.modifiedCount;
  }
}
