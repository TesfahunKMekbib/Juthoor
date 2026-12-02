// T6 e2e (plan arch-microservices section 3): the api-gateway in front of the existing single-process app, which
// accepts only gateway-signed identities (GATEWAY_SIGNING_KEY). Real HTTP end to end on a throwaway MongoDB.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import mongoose, { type Connection } from 'mongoose';
import type { ParticipantResolver } from '../libs/common/identity/participant.js';
import {
  PARTICIPANT_HEADER,
  REQUEST_ID_HEADER,
  SIGNATURE_HEADER,
  signIdentity,
  TIMESTAMP_HEADER,
} from '../libs/common/identity/gateway-signing.js';
import { boot, DB_NAME, type Json, KEY, makeJpeg, MONGODB_URI, setEnv, uniq, urlOf, waitFor } from './helpers/e2e.js';

const SIGNING_KEY = 'gateway-e2e-signing-key-0123456789abcdef';
const restoreBase = setEnv({
  UPLOAD_MAX_FILE_MB: '1',
  UPLOAD_MAX_FILES: '6',
  LOCATION_ENCRYPTION_KEY: KEY,
  OUTBOX_POLL_MS: '50',
  AI_PROVIDER: 'mock',
  AI_MOCK_MODE: 'fixed',
  VERIFY_WORKER: 'on',
  VERIFY_POLL_MS: '100',
});

const gatewayEnv = (service: string, over: Record<string, string | undefined> = {}) => ({
  NODE_ENV: 'development',
  JUTHOOR_DEV_PARTICIPANT: 'true',
  GATEWAY_SIGNING_KEY: SIGNING_KEY,
  ACTIVITY_SERVICE_URL: service,
  UPLOAD_MAX_FILE_MB: '1',
  UPLOAD_MAX_FILES: '6',
  ...over,
});

let service: INestApplication;
let serviceUrl = ''; // with trailing slash
let gateway: INestApplication;
let gw = '';
const extra: INestApplication[] = [];
let jpeg: Buffer;
let treeTypeId = '';

async function startGateway(
  env: Record<string, string | undefined>,
  resolver?: ParticipantResolver,
): Promise<{ app: INestApplication; base: string }> {
  const { createGatewayApp } = await import('../apps/api-gateway/src/gateway.bootstrap.js');
  const { app } = await createGatewayApp(env, { logger: false, ...(resolver ? { resolver } : {}) });
  await app.listen(0, '127.0.0.1');
  return { app, base: urlOf(app) };
}

const data = () => ({
  activityTypeId: treeTypeId,
  description: 'Planted two ghaf trees',
  doneAt: new Date(Date.now() - 3600_000).toISOString(),
  location: { source: 'manual', emirate: 'Dubai', area: 'Al Barsha' },
  answers: { species: 'Ghaf' },
  amount: { value: 2 },
  photoKinds: ['photo'],
});

function form(photo: Buffer = jpeg): FormData {
  const f = new FormData();
  f.append('data', JSON.stringify(data()));
  f.append('photos', new Blob([new Uint8Array(photo)], { type: 'image/jpeg' }), 'p.jpg');
  return f;
}

const signedHeaders = (over: Record<string, string> = {}, now = Date.now(), method = 'GET') => {
  const s = signIdentity(
    SIGNING_KEY,
    '000000000000000000000d01',
    randomUUID(),
    { method, route: '/api/activities' },
    now,
  );
  return {
    [PARTICIPANT_HEADER]: s.participantId,
    [REQUEST_ID_HEADER]: s.requestId,
    [TIMESTAMP_HEADER]: s.timestamp,
    [SIGNATURE_HEADER]: s.signature,
    ...over,
  };
};

beforeAll(async () => {
  jpeg = await makeJpeg();
  service = await boot({
    NODE_ENV: 'development',
    JUTHOOR_DEV_PARTICIPANT: 'true', // signing wins: the service ignores the dev participant when a key is set
    GATEWAY_SIGNING_KEY: SIGNING_KEY,
    LOCATION_ENCRYPTION_KEY: KEY,
    MONGODB_URI,
  });
  serviceUrl = urlOf(service);
  const { seedActivityTypes } = await import('../src/dev/seed.js');
  await seedActivityTypes(service.get(getModelToken('ActivityType')));
  const tree = await service
    .get<Connection>(getConnectionToken())
    .collection('activityTypes')
    .findOne({ code: 'TREE_PLANTING' });
  treeTypeId = String(tree!._id);
  ({ app: gateway, base: gw } = await startGateway(gatewayEnv(serviceUrl.replace(/\/$/, ''))));
}, 60_000);

afterAll(async () => {
  for (const a of extra) await a.close();
  await gateway?.close();
  await service?.close();
  restoreBase();
  expect(DB_NAME).toMatch(/^juthoor_e2e_[0-9a-f]{12}$/);
  const c = await mongoose.createConnection(MONGODB_URI).asPromise();
  try {
    await c.dropDatabase();
  } finally {
    await c.close();
  }
});

describe('through the gateway', () => {
  it('submits an activity and the AI verifies it (FR-009-012, FR-015, FR-028); the contract passes through unchanged', async () => {
    const types = await fetch(`${gw}api/activity-types`);
    expect(types.status).toBe(200);
    expect(types.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
    expect(types.headers.get('x-juthoor-dev-participant')).toBe('true');

    const key = uniq();
    const res = await fetch(`${gw}api/activities`, {
      method: 'POST',
      body: form(),
      headers: { 'Idempotency-Key': key },
    });
    const created = (await res.json()) as Json;
    expect(res.status).toBe(201);
    expect(created.status).toBe('submitted');

    // a retry with the same key is a replay: 200, same activity (FR-015)
    const replay = await fetch(`${gw}api/activities`, {
      method: 'POST',
      body: form(),
      headers: { 'Idempotency-Key': key },
    });
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as Json).id).toBe(created.id);

    const final = await waitFor(
      async () => (await (await fetch(`${gw}api/activities/${created.id}`)).json()) as Json,
      (a) => a.status !== 'submitted' && a.status !== 'under_review',
    );
    expect(final.status).toBe('accepted');

    const list = (await (await fetch(`${gw}api/activities?status=accepted`)).json()) as Json;
    expect(list.items.map((a: Json) => a.id)).toContain(created.id);
    const photoId = final.photos[0].id as string;
    const photo = await fetch(`${gw}api/activities/${created.id}/photos/${photoId}`);
    expect(photo.status).toBe(200);
    expect(photo.headers.get('content-type')).toMatch(/^image\//);
    expect(photo.headers.get('cache-control')).toBe('private, no-store');
  }, 60_000);

  it("keeps ownership checks in the service: a second participant cannot read the first one's activity or photo (NFR-025)", async () => {
    const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
    const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
    // test-only resolver: the participant is whatever the test names; the gateway still signs it for the service
    const resolver: ParticipantResolver = {
      resolve: (req) => {
        const id = req.headers?.['x-test-participant'];
        return typeof id === 'string' ? { participantId: id } : null;
      },
    };
    const { app, base } = await startGateway(gatewayEnv(serviceUrl.replace(/\/$/, '')), resolver);
    extra.push(app);
    const as = (id: string, h: Record<string, string> = {}) => ({ 'x-test-participant': id, ...h });

    const created = await fetch(`${base}api/activities`, {
      method: 'POST',
      body: form(),
      headers: as(A, { 'Idempotency-Key': uniq() }),
    });
    expect(created.status).toBe(201);
    const activity = (await created.json()) as Json;
    const photoId = activity.photos[0].id as string;

    expect((await fetch(`${base}api/activities/${activity.id}`, { headers: as(A) })).status).toBe(200);
    const stolen = await fetch(`${base}api/activities/${activity.id}`, { headers: as(B) });
    expect(stolen.status).toBe(404);
    expect((await fetch(`${base}api/activities/${activity.id}/photos/${photoId}`, { headers: as(B) })).status).toBe(
      404,
    );
    expect((await fetch(`${base}api/activities/${activity.id}/photos/${photoId}`, { headers: as(A) })).status).toBe(
      200,
    );
    const listB = (await (await fetch(`${base}api/activities`, { headers: as(B) })).json()) as Json;
    expect(listB.items).toEqual([]);
    // a client cannot pick the owner with the signed-identity headers either
    const forged = await fetch(`${base}api/activities/${activity.id}`, {
      headers: as(B, { 'x-juthoor-participant': A }),
    });
    expect(forged.status).toBe(404);
    // no participant at all
    expect((await fetch(`${base}api/activities/${activity.id}`)).status).toBe(401);
  });

  it('routes only the allowlisted method and path: HEAD, OPTIONS, other cases and encoded separators are 404', async () => {
    for (const [method, path] of [
      ['HEAD', 'api/activities'],
      ['OPTIONS', 'api/activities'],
      ['GET', 'API/activities'],
      ['GET', 'api/Activities'],
      ['GET', 'api/activities/a%2Fb'],
      ['GET', 'api/activities/a%2fb/photos/c'],
      ['GET', 'api/activities/a%5Cb'],
      ['GET', 'api/activities/%2e%2e/%2e%2e/internal'],
    ]) {
      const res = await fetch(`${gw}${path}`, { method });
      expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 404`);
      if (method !== 'HEAD') expect(await res.json()).toMatchObject({ code: 'resource.notFound' });
    }
  });

  it('ignores forged X-Juthoor-* and X-Forwarded-* headers: the service still sees the gateway-resolved participant', async () => {
    const key = uniq();
    const created = await fetch(`${gw}api/activities`, {
      method: 'POST',
      body: form(),
      headers: { 'Idempotency-Key': key },
    });
    const activity = (await created.json()) as Json;
    const forged = {
      'x-juthoor-participant': '000000000000000000000d02',
      'x-juthoor-signature': 'a'.repeat(64),
      'x-juthoor-timestamp': String(Date.now()),
      'x-juthoor-service-key': 'x'.repeat(40),
      'x-juthoor-dev-participant': 'false',
      'x-forwarded-for': '6.6.6.6',
      'x-request-id': 'forged',
    };
    const res = await fetch(`${gw}api/activities/${activity.id}`, { headers: forged });
    expect(res.status).toBe(200); // still the dev participant who owns it
    expect(res.headers.get('x-request-id')).not.toBe('forged');
  });

  it('keys the anonymous rate limit by the socket address, not by X-Forwarded-For', async () => {
    const anon = await startGateway(
      gatewayEnv(serviceUrl.replace(/\/$/, ''), {
        NODE_ENV: 'test',
        JUTHOOR_DEV_PARTICIPANT: undefined,
        RATE_LIMIT_ANON_IP_PER_MIN: '3',
      }),
    );
    extra.push(anon.app);
    for (let i = 0; i < 3; i++) {
      const r = await fetch(`${anon.base}api/activity-types`, { headers: { 'x-forwarded-for': `10.0.0.${i}` } });
      expect(r.status).toBe(200);
    }
    const res = await fetch(`${anon.base}api/activity-types`, { headers: { 'x-forwarded-for': '10.9.9.9' } });
    expect(res.status).toBe(429);
  });

  it('aborts a chunked upload over the cap with 413 upload.tooLarge (no Content-Length), upstream stops receiving (M1)', async () => {
    // A sink that reads everything stands in for the service, so the gateway's own cap is what is measured.
    let received = 0;
    const http = await import('node:http');
    const sink = http.createServer((req, res) => {
      req.on('data', (c: Buffer) => (received += c.length));
      req.on('error', () => undefined);
      req.on('end', () => res.end('{}'));
    });
    await new Promise<void>((r) => sink.listen(0, '127.0.0.1', r));
    const sinkPort = (sink.address() as { port: number }).port;
    const { app, base } = await startGateway(gatewayEnv(`http://127.0.0.1:${sinkPort}`));
    extra.push(app);
    try {
      const chunk = new Uint8Array(512 * 1024);
      let sent = 0;
      const body = new ReadableStream({
        pull(c) {
          if (sent++ >= 30) c.close();
          else c.enqueue(chunk);
        },
      });
      const res = await fetch(`${base}api/activities`, {
        method: 'POST',
        body,
        duplex: 'half',
        headers: { 'Idempotency-Key': uniq(), 'Content-Type': 'application/octet-stream' },
      } as RequestInit);
      expect(res.status).toBe(413);
      expect(await res.json()).toMatchObject({ code: 'upload.tooLarge' });
      expect(received).toBeLessThan(10 * 1024 * 1024); // cap is 7 MiB; the 15 MiB body never fully arrives
    } finally {
      sink.closeAllConnections();
      await new Promise<void>((r) => sink.close(() => r()));
    }
  });

  it('answers 404 resource.notFound for /api/internal/** and /internal/** and never reaches the service', async () => {
    for (const p of [
      'api/internal/v1/activities/000000000000000000000001/verification-subject',
      'internal/v1/activities/000000000000000000000001/verification-subject',
      'api/auth/login',
    ]) {
      const res = await fetch(`${gw}${p}`);
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({ statusCode: 404, code: 'resource.notFound' });
    }
    // and the service itself still protects /internal/** with the service key
    const direct = await fetch(`${serviceUrl}internal/v1/activities/000000000000000000000001/verification-subject`);
    expect(direct.status).toBe(401);
  });

  it('rejects a body over the cap with 413 upload.tooLarge and a missing Idempotency-Key with 400', async () => {
    const big = new FormData();
    big.append('photos', new Blob([new Uint8Array(8 * 1024 * 1024)]), 'big.jpg');
    const res = await fetch(`${gw}api/activities`, {
      method: 'POST',
      body: big,
      headers: { 'Idempotency-Key': uniq() },
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ code: 'upload.tooLarge' });

    const noKey = await fetch(`${gw}api/activities`, { method: 'POST', body: form() });
    expect(noKey.status).toBe(400);
    expect(await noKey.json()).toMatchObject({ code: 'request.idempotencyKeyMissing' });
  });

  it('serves aggregated health, and 503 service.unavailable when the service is down', async () => {
    const ok = await fetch(`${gw}api/health`);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: 'ok', services: { activity: 'up' } });

    const down = await startGateway(gatewayEnv('http://127.0.0.1:1'));
    extra.push(down.app);
    const health = await fetch(`${down.base}api/health`);
    expect(health.status).toBe(503);
    expect(await health.json()).toEqual({ status: 'degraded', services: { activity: 'down' } });
    const res = await fetch(`${down.base}api/activities`);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ statusCode: 503, code: 'service.unavailable' });
  });

  it('answers 429 request.rateLimited with Retry-After after the per-participant limit', async () => {
    const limited = await startGateway(
      gatewayEnv(serviceUrl.replace(/\/$/, ''), { RATE_LIMIT_PARTICIPANT_PER_MIN: '3' }),
    );
    extra.push(limited.app);
    for (let i = 0; i < 3; i++) expect((await fetch(`${limited.base}api/activities`)).status).toBe(200);
    const res = await fetch(`${limited.base}api/activities`);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect(await res.json()).toMatchObject({ code: 'request.rateLimited' });
  });

  it('answers 401 auth.required when the dev participant is off', async () => {
    const off = await startGateway(
      gatewayEnv(serviceUrl.replace(/\/$/, ''), { NODE_ENV: 'test', JUTHOOR_DEV_PARTICIPANT: undefined }),
    );
    extra.push(off.app);
    const res = await fetch(`${off.base}api/activities`);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: 'auth.required' });
    expect((await fetch(`${off.base}api/activity-types`)).status).toBe(200);
  });

  it('refuses to start with a bad configuration, naming the problem', async () => {
    const { createGatewayApp } = await import('../apps/api-gateway/src/gateway.bootstrap.js');
    const start = (env: Record<string, string | undefined>) => createGatewayApp(env, { logger: false });
    await expect(start(gatewayEnv('http://x:1', { GATEWAY_SIGNING_KEY: 'short' }))).rejects.toThrow(
      /GATEWAY_SIGNING_KEY must be at least 32 characters/,
    );
    await expect(start(gatewayEnv('http://x:1', { GATEWAY_SIGNING_KEY: 'ab'.repeat(20) }))).rejects.toThrow(
      /GATEWAY_SIGNING_KEY is too predictable/,
    );
    // production: the plaintext upstream is refused (NFR-005)
    await expect(
      start(gatewayEnv('http://x:1', { NODE_ENV: 'production', JUTHOOR_DEV_PARTICIPANT: undefined })),
    ).rejects.toThrow(/ACTIVITY_SERVICE_URL must be https in production/);
    // production with the dev participant flag: refused before anything listens (ADR-0010)
    await expect(start(gatewayEnv('https://x:1', { NODE_ENV: 'production' }))).rejects.toThrow(
      /JUTHOOR_DEV_PARTICIPANT is set but NODE_ENV is not "development"/,
    );
  });
});

describe('service trusts only the gateway signature (NFR-033)', () => {
  const get = (headers: Record<string, string>) => fetch(`${serviceUrl}api/activities`, { headers });

  it('rejects a direct request with no identity, even though the dev participant flag is on', async () => {
    const res = await get({});
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: 'auth.required' });
  });

  it('rejects forged, expired and tampered signatures', async () => {
    expect((await get({ [PARTICIPANT_HEADER]: '000000000000000000000d01' })).status).toBe(401);
    expect((await get(signedHeaders({ [SIGNATURE_HEADER]: 'a'.repeat(64) }))).status).toBe(401);
    expect((await get(signedHeaders({}, Date.now() - 120_000))).status).toBe(401);
    expect((await get(signedHeaders({ [PARTICIPANT_HEADER]: '000000000000000000000d02' }))).status).toBe(401);
  });

  it('rejects a signature captured for GET when replayed as POST (bound to method and route)', async () => {
    const h = signedHeaders({}, Date.now(), 'GET');
    const res = await fetch(`${serviceUrl}api/activities`, {
      method: 'POST',
      body: form(),
      headers: { ...h, 'Idempotency-Key': uniq() },
    });
    expect(res.status).toBe(401);
  });

  it('accepts a valid signature once and rejects its replay', async () => {
    const h = signedHeaders();
    expect((await get(h)).status).toBe(200);
    expect((await get(h)).status).toBe(401);
  });

  it('serves public routes and GET /health without an identity', async () => {
    expect((await fetch(`${serviceUrl}api/activity-types`)).status).toBe(200);
    const health = await fetch(`${serviceUrl}health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: 'ok' });
  });
});
