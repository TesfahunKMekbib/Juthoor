// MongoOutboxStore against a real MongoDB (leases, two relays, re-lease after expiry, parking, purge, index use).
// The unit tests only fake the model, so the array-filter and $elemMatch semantics are proven here.
import mongoose, { type Connection, type Model, Schema, Types } from 'mongoose';
import { createEnvelope } from '../libs/contracts/index.js';
import {
  addOutboxIndex,
  MongoOutboxStore,
  OutboxEntryRecordSchema,
  pendingFilter,
  toOutboxRecord,
  type OutboxOwner,
} from '../libs/messaging/index.js';
import { DB_NAME, MONGODB_URI } from './helpers/e2e.js';

let conn: Connection;
let model: Model<OutboxOwner>;
const clock = { t: Date.parse('2026-12-01T10:00:00Z') };
const now = () => new Date(clock.t);
const LOCK_MS = 5_000;
const store = (ownerField: '_id' | 'activityId' = '_id') =>
  new MongoOutboxStore(model, { ownerField, lockMs: LOCK_MS, now });

const entry = (activityId: string, type: 'ActivitySubmitted' | 'ActivityDecided' = 'ActivitySubmitted') =>
  toOutboxRecord(
    type === 'ActivitySubmitted'
      ? createEnvelope('ActivitySubmitted', activityId, 'activity-service', {
          userId: 'a'.repeat(24),
          activityTypeCode: 'T',
          category: 'c',
          submittedAt: now().toISOString(),
        })
      : createEnvelope('ActivityDecided', activityId, 'activity-service', {
          userId: 'a'.repeat(24),
          status: 'accepted',
          reasonCode: null,
          decidedAt: now().toISOString(),
        }),
  );
const insert = async (types: ('ActivitySubmitted' | 'ActivityDecided')[] = ['ActivitySubmitted']) => {
  const _id = new Types.ObjectId();
  await model.collection.insertOne({ _id, outbox: types.map((t) => entry(String(_id), t)) });
  return String(_id);
};
const raw = (id: string) => model.collection.findOne({ _id: new Types.ObjectId(id) });

beforeAll(async () => {
  conn = await mongoose.createConnection(MONGODB_URI).asPromise();
  const schema = new Schema<OutboxOwner>({ outbox: [OutboxEntryRecordSchema] }, { collection: 'outboxProbe' });
  addOutboxIndex(schema);
  model = conn.model<OutboxOwner>('OutboxProbe', schema);
  await model.init();
});
beforeEach(async () => {
  await model.collection.deleteMany({});
  clock.t = Date.parse('2026-12-01T10:00:00Z');
});
afterAll(async () => {
  // Always drop this file's own random database, even when a test or the setup failed.
  try {
    await conn?.dropDatabase();
  } finally {
    await conn?.close();
  }
  expect(DB_NAME).toMatch(/^juthoor_e2e_[0-9a-f]{12}$/);
});

describe('MongoOutboxStore on a real MongoDB', () => {
  it('returns unpublished entries once and leases them: a second poll sees nothing until the lease expires', async () => {
    const id = await insert(['ActivitySubmitted', 'ActivityDecided']);
    const s = store();
    const first = await s.findPending(10);
    expect(first.map((e) => e.envelope.type)).toEqual(['ActivitySubmitted', 'ActivityDecided']);
    expect(first.every((e) => e.ownerId === id && e.envelope.activityId === id)).toBe(true);
    expect(await s.findPending(10)).toEqual([]); // leased
    clock.t += LOCK_MS - 1;
    expect(await s.findPending(10)).toEqual([]); // still leased
    clock.t += 2;
    expect((await s.findPending(10)).map((e) => e.envelope.type)).toEqual(['ActivitySubmitted', 'ActivityDecided']); // re-leased
  });

  it('two relays polling at once never take the same entry', async () => {
    const ids = await Promise.all(Array.from({ length: 6 }, () => insert()));
    const a = store();
    const b = store();
    const [x, y] = await Promise.all([a.findPending(3), b.findPending(3)]);
    const taken = [...x, ...y].map((e) => e.ownerId);
    expect(new Set(taken).size).toBe(taken.length); // disjoint
    expect(taken.length).toBeGreaterThanOrEqual(6 - 3); // each took up to its batch
    const rest = await a.findPending(10);
    expect(new Set([...taken, ...rest.map((e) => e.ownerId)])).toEqual(new Set(ids)); // together: everything exactly once
  });

  it('markSent publishes the entry for good, clears its lease, is idempotent and leaves its siblings pending', async () => {
    const id = await insert(['ActivitySubmitted', 'ActivityDecided']);
    const s = store();
    await s.findPending(10);
    await s.markSent(id, `ActivitySubmitted:${id}`, now());
    await s.markSent(id, `ActivitySubmitted:${id}`, new Date(0)); // second call changes nothing
    const doc = await raw(id);
    expect(doc!.outbox[0].publishedAt).toEqual(now());
    expect(doc!.outbox[0].lockedUntil).toBeNull();
    expect(doc!.outbox[1].publishedAt).toBeNull();
    clock.t += LOCK_MS + 1;
    expect((await s.findPending(10)).map((e) => e.envelope.type)).toEqual(['ActivityDecided']);
  });

  it('ignores documents without an outbox, with an empty one, or fully published', async () => {
    await model.collection.insertMany([
      { other: 1 },
      { outbox: [] },
      { outbox: [{ ...entry('x'), publishedAt: now() }] },
    ]);
    expect(await store().findPending(10)).toEqual([]);
  });

  it('works the same on `activityId` (verification jobs)', async () => {
    const activityId = new Types.ObjectId();
    await model.collection.insertOne({ activityId, outbox: [entry(String(activityId))] });
    const s = store('activityId');
    const [e] = await s.findPending(1);
    expect(e!.ownerId).toBe(String(activityId));
    await s.markSent(String(activityId), e!.envelope.eventId, now());
    expect((await model.collection.findOne({ activityId }))!.outbox[0].publishedAt).toEqual(now());
  });

  it('parks a poison entry after N failures: stays unpublished, never returned again, siblings unaffected', async () => {
    const id = await insert(['ActivitySubmitted', 'ActivityDecided']);
    const s = store();
    const bad = `ActivitySubmitted:${id}`;
    expect(await s.recordFailure(id, bad, 3, now())).toBe(false);
    expect(await s.recordFailure(id, bad, 3, now())).toBe(false);
    expect((await raw(id))!.outbox[0]).toMatchObject({ attempts: 2, failedAt: null });
    expect(await s.recordFailure(id, bad, 3, now())).toBe(true);
    const doc = await raw(id);
    expect(doc!.outbox[0]).toMatchObject({ attempts: 3, failedAt: now(), publishedAt: null });
    expect(doc!.outbox[1]).toMatchObject({ attempts: 0, failedAt: null });
    expect(await s.recordFailure(id, bad, 3, now())).toBe(false); // already parked: not counted again
    expect((await s.findPending(10)).map((e) => e.envelope.type)).toEqual(['ActivityDecided']);
    clock.t += 10 * LOCK_MS;
    expect((await s.findPending(10)).map((e) => e.envelope.type)).toEqual(['ActivityDecided']); // parked stays parked
  });

  it('a failed publish releases the lease so the next poll can retry at once', async () => {
    const id = await insert();
    const s = store();
    await s.findPending(1);
    await s.recordFailure(id, `ActivitySubmitted:${id}`, 10, now());
    expect((await s.findPending(1)).map((e) => e.ownerId)).toEqual([id]);
  });

  it('purges only published entries older than the cut-off (data minimisation, NFR-004)', async () => {
    const id = await insert(['ActivitySubmitted', 'ActivityDecided']);
    const other = await insert();
    const s = store();
    const old = new Date(clock.t - 48 * 3_600_000);
    await s.markSent(id, `ActivitySubmitted:${id}`, old);
    await s.markSent(id, `ActivityDecided:${id}`, now());
    const removed = await s.purgePublished(new Date(clock.t - 24 * 3_600_000));
    expect(removed).toBe(1);
    expect((await raw(id))!.outbox.map((e: { eventId: string }) => e.eventId)).toEqual([`ActivityDecided:${id}`]);
    expect((await raw(other))!.outbox).toHaveLength(1); // unpublished entries are never purged
  });

  it('the exact poll query uses the partial index and the index holds unpublished entries only', async () => {
    await insert();
    const plan = await model.collection.find(pendingFilter(now())).explain();
    expect(JSON.stringify(plan.queryPlanner.winningPlan)).toContain('IXSCAN');
    const idx = (await model.collection.indexes()).find((i) => 'outbox.publishedAt' in (i.key as object));
    expect(idx!.partialFilterExpression).toEqual({ 'outbox.publishedAt': { $type: 'null' } });
  });
});
