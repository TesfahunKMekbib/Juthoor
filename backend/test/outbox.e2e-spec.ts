// T4a e2e (arch-microservices plan section 2, steps 2 and 5; section 7): outbox, order-insensitive consumers and the
// internal API, against a throwaway MongoDB. VERIFY_WORKER=off, so the test plays verification-service by publishing
// its events on the in-process bus.
import type { INestApplication } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import mongoose, { type Connection, Types } from 'mongoose';
import { pendingFilter } from '../libs/messaging/index.js';
import {
  boot,
  DB_NAME,
  getJson,
  type Json,
  KEY,
  makeJpeg,
  MONGODB_URI,
  postActivity,
  setEnv,
  uniq,
  urlOf,
  waitFor,
} from './helpers/e2e.js';

const SERVICE_KEY = 'e2e-internal-service-key-0123456789abcdef';
const restore = setEnv({
  UPLOAD_MAX_FILE_MB: '1',
  UPLOAD_MAX_FILES: '6',
  LOCATION_ENCRYPTION_KEY: KEY,
  AI_PROVIDER: 'mock',
  VERIFY_WORKER: 'off',
  OUTBOX_POLL_MS: '50',
  INTERNAL_SERVICE_KEY: SERVICE_KEY,
});

let app: INestApplication;
let base: string;
let conn: Connection;
let jpeg: Buffer;
let typeId = '';

const data = () => ({
  activityTypeId: typeId,
  description: 'Outbox description 77c1',
  doneAt: new Date(Date.now() - 3600_000).toISOString(),
  location: { source: 'manual', emirate: 'Sharjah', area: 'Outboxville' },
  answers: { species: 'Ghaf' },
  amount: { value: 2 },
  photoKinds: ['photo'],
});
const submit = async () => {
  const r = await postActivity(base, data(), [jpeg], uniq());
  expect(r.status).toBe(201);
  return r.body.id as string;
};
const doc = (id: string) => conn.collection('activities').findOne({ _id: new Types.ObjectId(id) });
/** Waits until every outbox entry of the activity is published: the relay is idle, so state assertions are final. */
const drained = (id: string) =>
  waitFor(
    async () => {
      const entries = ((await doc(id))?.outbox ?? []) as { publishedAt: Date | null }[];
      return entries.length > 0 && entries.every((e) => e.publishedAt);
    },
    (done) => done,
  );
const status = async (id: string) => (await getJson(base, `/activities/${id}`)).body as Json;
const internal = (path: string, key: string | null = SERVICE_KEY) =>
  fetch(`${base}internal/v1/activities/${path}`, { headers: key ? { 'x-juthoor-service-key': key } : {} });

const decided = async (id: string, st: 'accepted' | 'rejected', reasonCode: string | null) => {
  const { createEnvelope } = await import('../libs/contracts/index.js');
  const { EventBus } = await import('../libs/messaging/index.js');
  await app.get(EventBus).publish(
    createEnvelope('VerificationDecided', id, 'verification-service', {
      status: st,
      reasonCode,
      decidedAt: new Date().toISOString(),
    }),
  );
};
const deferred = async (id: string, attempt: number, reasonCode: string) => {
  const { createEnvelope } = await import('../libs/contracts/index.js');
  const { EventBus } = await import('../libs/messaging/index.js');
  await app
    .get(EventBus)
    .publish(
      createEnvelope(
        'VerificationDeferred',
        id,
        'verification-service',
        { reasonCode, attempt },
        { eventIdSuffix: attempt },
      ),
    );
};

beforeAll(async () => {
  jpeg = await makeJpeg();
  app = await boot({
    NODE_ENV: 'development',
    JUTHOOR_DEV_PARTICIPANT: 'true',
    LOCATION_ENCRYPTION_KEY: KEY,
    MONGODB_URI,
  });
  conn = app.get<Connection>(getConnectionToken());
  base = urlOf(app);
  const { seedActivityTypes } = await import('../src/dev/seed.js');
  await seedActivityTypes(app.get(getModelToken('ActivityType')));
  typeId = String((await conn.collection('activityTypes').findOne({ code: 'TREE_PLANTING' }))!._id);
}, 60_000);

afterAll(async () => {
  await app?.close();
  restore();
  expect(DB_NAME).toMatch(/^juthoor_e2e_[0-9a-f]{12}$/);
  const c = await mongoose.createConnection(MONGODB_URI).asPromise();
  try {
    await c.dropDatabase();
  } finally {
    await c.close();
  }
});

describe('activity outbox (FR-015, FR-028)', () => {
  it('writes ActivitySubmitted with the activity and the relay marks it published', async () => {
    const id = await submit();
    const a = await doc(id);
    expect(a!.outbox).toHaveLength(1);
    expect(a!.outbox[0]).toMatchObject({ eventId: `ActivitySubmitted:${id}`, type: 'ActivitySubmitted' });
    await waitFor(
      async () => (await doc(id))!.outbox[0].publishedAt,
      (p) => p instanceof Date,
    );
    const final = await doc(id);
    expect(JSON.stringify(final!.outbox)).not.toMatch(/Outbox description|Sharjah|Outboxville|Ghaf/);
    // the API view never exposes the outbox
    expect(JSON.stringify(await status(id))).not.toContain('outbox');
  });

  it('has a partial index on unpublished entries only', async () => {
    const idx = (await conn.collection('activities').indexes()).find((i) => 'outbox.publishedAt' in (i.key as object));
    expect(idx).toBeDefined();
    expect(idx!.partialFilterExpression).toEqual({ 'outbox.publishedAt': { $type: 'null' } });
    const jobs = (await conn.collection('verificationJobs').indexes()).find(
      (i) => 'outbox.publishedAt' in (i.key as object),
    );
    expect(jobs?.partialFilterExpression).toEqual({ 'outbox.publishedAt': { $type: 'null' } });
  });

  it('uses the partial index for the relay poll', async () => {
    const plan = await conn.collection('activities').find(pendingFilter(new Date())).explain();
    expect(JSON.stringify(plan.queryPlanner.winningPlan)).toContain('IXSCAN');
  });
});

describe('verification consumers: duplicates and any order (plan step 5, FR-026-028)', () => {
  it('a duplicate VerificationDecided decides once and writes ActivityAccepted once', async () => {
    const id = await submit();
    await decided(id, 'accepted', null);
    await waitFor(
      () => status(id),
      (a) => a.status === 'accepted',
    );
    await decided(id, 'accepted', null); // duplicate delivery
    await decided(id, 'rejected', 'verification.lowRelevance'); // a conflicting late one loses too
    await waitFor(
      async () => (await doc(id))!.outbox.filter((e: Json) => e.type === 'ActivityAccepted').length,
      (n) => n >= 1,
    );
    await drained(id);
    const a = await doc(id);
    expect(a!.status).toBe('accepted');
    expect(a!.statusHistory.map((h: Json) => h.to)).toEqual(['submitted', 'accepted']);
    expect(a!.outbox.map((e: Json) => e.type).sort()).toEqual([
      'ActivityAccepted',
      'ActivityDecided',
      'ActivitySubmitted',
    ]);
    await waitFor(
      async () => ((await doc(id))!.outbox as Json[]).every((e) => e.publishedAt),
      (ok) => ok,
    );
  });

  it('a Deferred that arrives after the decision changes nothing', async () => {
    const id = await submit();
    await decided(id, 'rejected', 'verification.lowRelevance');
    await waitFor(
      () => status(id),
      (a) => a.status === 'rejected',
    );
    await deferred(id, 1, 'processing.retrying');
    await drained(id);
    expect(await status(id)).toMatchObject({ status: 'rejected', resultReasonCode: 'verification.lowRelevance' });
  });

  it('Deferred then Decided ends decided; a late "retrying" never overwrites "failedPermanently"', async () => {
    const id = await submit();
    await deferred(id, 1, 'processing.retrying');
    await waitFor(
      () => status(id),
      (a) => a.status === 'pending_technical_processing',
    );
    await decided(id, 'accepted', null);
    await waitFor(
      () => status(id),
      (a) => a.status === 'accepted',
    );
    expect((await status(id)).statusHistory.map((h: Json) => h.to)).toEqual([
      'submitted',
      'pending_technical_processing',
      'accepted',
    ]);

    const id2 = await submit();
    await deferred(id2, 3, 'processing.failedPermanently');
    await deferred(id2, 2, 'processing.retrying'); // out of order
    await deferred(id2, 1, 'processing.retrying');
    await waitFor(
      () => status(id2),
      (a) => a.resultReasonCode === 'processing.failedPermanently',
    );
    await drained(id2);
    expect(await status(id2)).toMatchObject({
      status: 'pending_technical_processing',
      resultReasonCode: 'processing.failedPermanently',
    });
  });
});

describe('delivery guarantees (review fixes)', () => {
  it('Deferred and Decided published back to back, without awaiting, still end accepted with one ActivityAccepted', async () => {
    const ids = await Promise.all(Array.from({ length: 8 }, () => submit()));
    await Promise.all(ids.flatMap((id) => [deferred(id, 1, 'processing.retrying'), decided(id, 'accepted', null)]));
    for (const id of ids) {
      await waitFor(
        () => status(id),
        (a) => a.status === 'accepted',
      );
      await drained(id);
      const a = await doc(id);
      expect(a!.outbox.filter((e: Json) => e.type === 'ActivityAccepted')).toHaveLength(1);
      expect(a!.outbox.filter((e: Json) => e.type === 'ActivityDecided')).toHaveLength(1);
      expect(a!.statusHistory.at(-1)).toMatchObject({ to: 'accepted' });
    }
  });

  it('a subscriber failure keeps the entry unsent and the relay redelivers it (no lost event)', async () => {
    const { EventBus } = await import('../libs/messaging/index.js');
    const seen: string[] = [];
    let failures = 1;
    const off = app.get(EventBus).subscribe('ActivitySubmitted', (e) => {
      seen.push(e.activityId);
      if (failures-- > 0) throw new Error('consumer down');
    });
    try {
      const id = await submit();
      await drained(id);
      expect(seen.filter((x) => x === id).length).toBeGreaterThanOrEqual(2); // first delivery failed, then retried
      expect(((await doc(id))!.outbox[0] as Json).attempts).toBeGreaterThanOrEqual(1);
    } finally {
      off();
    }
  });

  it('the boot backfill gives a waiting activity from before the outbox its ActivitySubmitted entry, once', async () => {
    const { ActivitiesService } = await import('../apps/activity-service/src/activity/activities.service.js');
    const id = await submit();
    await drained(id);
    await conn.collection('activities').updateOne({ _id: new Types.ObjectId(id) }, { $unset: { outbox: '' } });
    const svc = app.get(ActivitiesService);
    expect(await svc.backfillSubmittedEvents()).toBeGreaterThanOrEqual(1);
    const a = await doc(id);
    expect(a!.outbox).toHaveLength(1);
    expect(a!.outbox[0]).toMatchObject({ eventId: `ActivitySubmitted:${id}`, version: 1, publishedAt: null });
    await drained(id); // the relay publishes it
    expect(await svc.backfillSubmittedEvents()).toBe(0); // idempotent
    expect((await doc(id))!.outbox).toHaveLength(1);
  });
});

describe('internal API /internal/v1 (plan step 3, section 7; NFR-004-008, NFR-033)', () => {
  it('needs the service key: none or wrong gives 401, and a participant identity does not help', async () => {
    const id = await submit();
    for (const key of [null, 'wrong-key', SERVICE_KEY.slice(1)]) {
      const r = await internal(`${id}/verification-subject`, key);
      expect(r.status).toBe(401);
      expect(await r.json()).toMatchObject({ code: 'auth.serviceKeyInvalid' });
    }
    const asParticipant = await fetch(`${base}internal/v1/activities/${id}/verification-subject`, {
      headers: { 'X-Juthoor-Dev-Participant': 'true', authorization: `Bearer ${SERVICE_KEY.slice(1)}` },
    });
    expect(asParticipant.status).toBe(401);
  });

  it('is not reachable under the participant /api prefix', async () => {
    const id = await submit();
    const r = await fetch(`${base}api/internal/v1/activities/${id}/verification-subject`, {
      headers: { 'x-juthoor-service-key': SERVICE_KEY },
    });
    expect(r.status).toBe(404);
  });

  it('returns only the planned subject fields: emirate yes; no coordinates, area or user id', async () => {
    const id = await submit();
    const r = await internal(`${id}/verification-subject`);
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('private, no-store');
    const body = (await r.json()) as Json;
    expect(Object.keys(body).sort()).toEqual(
      ['amount', 'answers', 'description', 'doneAt', 'emirate', 'id', 'photos', 'status', 'type'].sort(),
    );
    expect(body).toMatchObject({
      id,
      status: 'submitted',
      emirate: 'Sharjah',
      amount: { value: 2, unit: 'trees' },
      type: { code: 'TREE_PLANTING', category: 'planting', neededKinds: expect.any(Array) },
    });
    expect(body.photos).toHaveLength(1);
    expect(JSON.stringify(body)).not.toMatch(/Outboxville|userId|coordinates|"lat"|"lng"/);

    const photo = await internal(`${id}/photos/${body.photos[0].id}`);
    expect(photo.status).toBe(200);
    expect(photo.headers.get('content-type')).toBe('image/jpeg');
    expect(photo.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await photo.arrayBuffer()).length).toBeGreaterThan(0);
  });

  it('404s for an unknown activity or photo and for malformed ids', async () => {
    const id = await submit();
    expect((await internal(`${new Types.ObjectId()}/verification-subject`)).status).toBe(404);
    expect((await internal('not-an-id/verification-subject')).status).toBe(404);
    expect((await internal(`${id}/photos/${new Types.ObjectId()}`)).status).toBe(404);
    expect((await internal(`${id}/photos/not-an-id`)).status).toBe(404);
  });
});
