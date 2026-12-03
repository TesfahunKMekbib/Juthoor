import { jest } from '@jest/globals';
import { Types, type Model } from 'mongoose';
import { createEnvelope } from '../contracts/index.js';
import { isDue, MongoOutboxStore, toEnvelope, toOutboxRecord, type OutboxOwner } from './mongo-outbox.js';
import { parseOutboxConfig } from './outbox-config.js';
import { OutboxRelayLifecycle } from './outbox-relay.lifecycle.js';
import type { OutboxRelay } from './outbox.js';

const T0 = new Date('2026-11-25T10:00:00Z');
const id = String(new Types.ObjectId());
const envelope = () =>
  createEnvelope(
    'VerificationDecided',
    id,
    'verification-service',
    {
      status: 'accepted',
      reasonCode: null,
      decidedAt: T0.toISOString(),
    },
    { now: T0 },
  );

describe('outbox records', () => {
  it('round-trips an envelope unchanged (same eventId, occurredAt and payload)', () => {
    const e = envelope();
    const r = toOutboxRecord(e);
    expect(r).toMatchObject({
      eventId: `VerificationDecided:${id}`,
      publishedAt: null,
      lockedUntil: null,
      createdAt: T0,
    });
    expect(toEnvelope(id, r)).toEqual(e);
    // the stored version is used, not a constant
    expect(toEnvelope(id, { ...r, version: 2 }).version).toBe(2);
    expect(toEnvelope(id, { ...r, version: undefined as never }).version).toBe(1); // entries written before
  });

  it('isDue: unpublished and not leased by another relay', () => {
    const r = toOutboxRecord(envelope());
    expect(isDue(r, T0)).toBe(true);
    expect(isDue({ ...r, publishedAt: T0 }, T0)).toBe(false);
    expect(isDue({ ...r, failedAt: T0 }, T0)).toBe(false); // parked
    expect(isDue({ ...r, lockedUntil: new Date(T0.getTime() + 1) }, T0)).toBe(false);
    expect(isDue({ ...r, lockedUntil: new Date(T0.getTime() - 1) }, T0)).toBe(true);
    expect(isDue({ ...r, lockedUntil: undefined as never, publishedAt: undefined as never }, T0)).toBe(true); // old docs
  });
});

describe('MongoOutboxStore', () => {
  const lean = (v: unknown) => ({ lean: () => Promise.resolve(v) });
  const make = (docs: unknown[]) => {
    const model = {
      findOneAndUpdate: jest.fn<(...a: unknown[]) => unknown>(),
      updateOne: jest.fn<(...a: unknown[]) => Promise<unknown>>().mockResolvedValue({}),
    };
    for (const d of docs) model.findOneAndUpdate.mockReturnValueOnce(lean(d));
    model.findOneAndUpdate.mockReturnValue(lean(null));
    const store = new MongoOutboxStore(model as unknown as Model<OutboxOwner>, {
      ownerField: 'activityId',
      lockMs: 5000,
      now: () => T0,
    });
    return { model, store };
  };

  it('leases the unpublished entries of each claimed document and returns them as envelopes', async () => {
    const free = toOutboxRecord(envelope());
    const sent = {
      ...toOutboxRecord(
        createEnvelope(
          'VerificationDeferred',
          id,
          'verification-service',
          { reasonCode: 'processing.retrying', attempt: 1 },
          { eventIdSuffix: 1 },
        ),
      ),
      publishedAt: T0,
    };
    const { model, store } = make([{ activityId: new Types.ObjectId(id), outbox: [sent, free] }]);
    const pending = await store.findPending(10);
    expect(pending).toEqual([{ ownerId: id, envelope: toEnvelope(id, free) }]);
    const call = model.findOneAndUpdate.mock.calls[0]!;
    expect((call[1] as { $set: Record<string, Date> }).$set['outbox.$[e].lockedUntil']).toEqual(
      new Date(T0.getTime() + 5000),
    );
    expect(call[2]).toMatchObject({ returnDocument: 'before', sort: { _id: 1 }, timestamps: false });
    expect(model.findOneAndUpdate).toHaveBeenCalledTimes(2); // second call found nothing
  });

  it('stops at the limit and tolerates documents without an outbox', async () => {
    const r = toOutboxRecord(envelope());
    const { model, store } = make([
      { activityId: new Types.ObjectId(id), outbox: [r] },
      { activityId: new Types.ObjectId(id) },
    ]);
    expect(await store.findPending(1)).toHaveLength(1);
    expect(model.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(await store.findPending(5)).toEqual([]);
  });

  it('markSent sets publishedAt on the one unpublished entry and clears its lease; invalid owners are ignored', async () => {
    const { model, store } = make([]);
    await store.markSent(id, 'E1', T0);
    const [filter, update, opts] = model.updateOne.mock.calls[0]! as [
      Record<string, unknown>,
      Record<string, Record<string, unknown>>,
      Record<string, unknown>,
    ];
    expect(filter).toMatchObject({ activityId: new Types.ObjectId(id), 'outbox.eventId': 'E1' });
    expect(update.$set).toEqual({ 'outbox.$[e].publishedAt': T0, 'outbox.$[e].lockedUntil': null });
    expect(opts).toMatchObject({ arrayFilters: [{ 'e.eventId': 'E1', 'e.publishedAt': null }], timestamps: false });
    await store.markSent('nope', 'E1', T0);
    expect(model.updateOne).toHaveBeenCalledTimes(1);
  });

  it('recordFailure counts the failure, then parks only once attempts reach the limit', async () => {
    const { model, store } = make([]);
    model.updateOne.mockResolvedValueOnce({}).mockResolvedValueOnce({ modifiedCount: 0 });
    expect(await store.recordFailure(id, 'E1', 3, T0)).toBe(false);
    expect(model.updateOne.mock.calls[0]![1]).toEqual({
      $inc: { 'outbox.$[e].attempts': 1 },
      $set: { 'outbox.$[e].lockedUntil': null },
    });
    expect((model.updateOne.mock.calls[1]![2] as { arrayFilters: unknown[] }).arrayFilters[0]).toMatchObject({
      'e.attempts': { $gte: 3 },
    });
    model.updateOne.mockResolvedValueOnce({}).mockResolvedValueOnce({ modifiedCount: 1 });
    expect(await store.recordFailure(id, 'E1', 3, T0)).toBe(true);
    expect(await store.recordFailure('nope', 'E1', 3, T0)).toBe(false);
  });

  it('purgePublished pulls only entries published before the cut-off', async () => {
    const model = {
      updateMany: jest.fn<(...a: unknown[]) => Promise<unknown>>().mockResolvedValue({ modifiedCount: 2 }),
    };
    const store = new MongoOutboxStore(model as unknown as Model<OutboxOwner>, { ownerField: '_id', lockMs: 1 });
    expect(await store.purgePublished(T0)).toBe(2);
    expect(model.updateMany.mock.calls[0]![1]).toEqual({ $pull: { outbox: { publishedAt: { $lt: T0 } } } });
  });

  it('defaults the clock to the real time', async () => {
    const model = { findOneAndUpdate: jest.fn(() => lean(null)) };
    const store = new MongoOutboxStore(model as unknown as Model<OutboxOwner>, { ownerField: '_id', lockMs: 1 });
    expect(await store.findPending(1)).toEqual([]);
  });
});

describe('parseOutboxConfig', () => {
  it('has defaults within the plan budget and validates values', () => {
    expect(parseOutboxConfig({})).toEqual({
      pollMs: 500,
      batchSize: 50,
      lockMs: 10000,
      maxAttempts: 10,
      retentionMs: 86_400_000,
    });
    expect(parseOutboxConfig({ OUTBOX_POLL_MS: '50', OUTBOX_BATCH_SIZE: '5', OUTBOX_LOCK_MS: '200' })).toEqual({
      pollMs: 50,
      batchSize: 5,
      lockMs: 200,
      maxAttempts: 10,
      retentionMs: 86_400_000,
    });
    expect(parseOutboxConfig({ OUTBOX_MAX_ATTEMPTS: '3', OUTBOX_RETENTION_MS: '3600000' })).toMatchObject({
      maxAttempts: 3,
      retentionMs: 3_600_000,
    });
    expect(() => parseOutboxConfig({ OUTBOX_MAX_ATTEMPTS: '0' })).toThrow(/OUTBOX_MAX_ATTEMPTS/);
    expect(() => parseOutboxConfig({ OUTBOX_RETENTION_MS: '5' })).toThrow(/OUTBOX_RETENTION_MS/);
    expect(() => parseOutboxConfig({ OUTBOX_POLL_MS: '1' })).toThrow(/OUTBOX_POLL_MS/);
    expect(() => parseOutboxConfig({ OUTBOX_BATCH_SIZE: 'x' })).toThrow(/OUTBOX_BATCH_SIZE/);
  });
});

describe('OutboxRelayLifecycle', () => {
  it('starts with the module and stops on destroy', async () => {
    const relay = { start: jest.fn(), stop: jest.fn(() => Promise.resolve()) };
    const l = new OutboxRelayLifecycle(relay as unknown as OutboxRelay);
    l.onModuleInit();
    await l.onModuleDestroy();
    expect(relay.start).toHaveBeenCalledTimes(1);
    expect(relay.stop).toHaveBeenCalledTimes(1);
  });
});
