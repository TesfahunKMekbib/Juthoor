import { ThrottlerStorageService } from '@nestjs/throttler';
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import type { ParticipantResolver } from '../../../libs/common/identity/participant.js';
import { ReplayGuard, verifyIdentity } from '../../../libs/common/identity/gateway-signing.js';
import { createGatewayHandler, type AccessLogEntry } from './gateway-handler.js';
import { RateLimiter } from './rate-limiter.js';
import type { ProxyHandler } from './upstream-proxy.js';

const KEY = 'gateway-signing-key-0123456789abcdef';
const PID = '000000000000000000000d01';

interface Harness {
  base: string;
  forwarded: http.IncomingHttpHeaders[];
  logs: AccessLogEntry[];
  close(): Promise<void>;
}

async function start(
  over: {
    resolver?: ParticipantResolver;
    limits?: { enabled: boolean; participantPerMin: number; submitPerMin: number; anonIpPerMin: number };
    proxy?: ProxyHandler;
    probe?: () => Promise<boolean>;
    maxBodyBytes?: number;
  } = {},
): Promise<Harness> {
  const storage = new ThrottlerStorageService();
  const forwarded: http.IncomingHttpHeaders[] = [];
  const logs: AccessLogEntry[] = [];
  const handler = createGatewayHandler({
    healthCacheMs: 0,
    config: {
      activityServiceUrl: new URL('http://activity:3001'),
      verificationServiceUrl: new URL('http://verification:3002'),
      signingKey: KEY,
      maxBodyBytes: over.maxBodyBytes ?? 1000,
    },
    resolver: over.resolver ?? { resolve: () => ({ participantId: PID }) },
    limiter: new RateLimiter(
      over.limits ?? { enabled: true, participantPerMin: 120, submitPerMin: 20, anonIpPerMin: 3000 },
      storage,
    ),
    proxy:
      over.proxy ??
      ((req, res) => {
        forwarded.push({ ...req.headers });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"proxied":true}');
      }),
    probe: over.probe ?? (async () => true),
    log: (e) => logs.push(e),
  });
  const server = http.createServer((req, res) => void handler(req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    forwarded,
    logs,
    close: () =>
      new Promise<void>((r) => {
        storage.onApplicationShutdown();
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

describe('gateway handler (plan section 3)', () => {
  let h: Harness;
  afterEach(async () => h?.close());

  it('forwards an allowed route with a signed identity and a generated request id', async () => {
    h = await start();
    const res = await fetch(`${h.base}/api/activities/abc123`, {
      headers: { 'x-forwarded-for': '6.6.6.6', 'x-juthoor-participant': 'forged', 'x-request-id': 'mine' },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ proxied: true });
    const rid = res.headers.get('x-request-id') as string;
    expect(rid).toMatch(/^[0-9a-f-]{36}$/);
    expect(rid).not.toBe('mine');
    const fwd = h.forwarded[0];
    expect(fwd['x-request-id']).toBe(rid);
    expect(fwd['x-forwarded-for']).toBeUndefined();
    expect(fwd['x-juthoor-participant']).toBe(PID);
    const verified = verifyIdentity(KEY, fwd, { method: 'GET', route: '/api/activities/:id' });
    expect(verified).toMatchObject({ ok: true, participantId: PID, requestId: rid });
  });

  it('answers 404 resource.notFound for everything outside the allowlist, /internal/** included', async () => {
    h = await start();
    for (const [m, p] of [
      ['GET', '/api/internal/v1/activities/a/verification-subject'],
      ['GET', '/internal/v1/activities/a/verification-subject'],
      ['GET', '/api/auth/login'],
      ['DELETE', '/api/activities/abc'],
      ['GET', '/'],
    ]) {
      const res = await fetch(`${h.base}${p}`, { method: m });
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({ statusCode: 404, code: 'resource.notFound' });
    }
    expect(h.forwarded).toHaveLength(0);
  });

  it('answers 401 auth.required on participant routes without a participant, but serves public ones', async () => {
    h = await start({ resolver: { resolve: () => null } });
    const res = await fetch(`${h.base}/api/activities`);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: 'auth.required' });
    const pub = await fetch(`${h.base}/api/activity-types`);
    expect(pub.status).toBe(200);
    expect(h.forwarded[0]['x-juthoor-participant']).toBeUndefined();
    expect(h.forwarded[0]['x-juthoor-signature']).toBeUndefined();
  });

  it('rejects a too-large Content-Length with 413 upload.tooLarge before proxying (FR-021)', async () => {
    h = await start({ maxBodyBytes: 100 });
    const res = await fetch(`${h.base}/api/activities`, {
      method: 'POST',
      headers: { 'idempotency-key': 'k1' },
      body: 'x'.repeat(101),
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ statusCode: 413, code: 'upload.tooLarge' });
    expect(h.forwarded).toHaveLength(0);
  });

  it('compares Content-Length numerically: leading zeros cannot slip under the cap (M1)', async () => {
    h = await start({ maxBodyBytes: 100 });
    const port = Number(new URL(h.base).port);
    const status = await new Promise<string>((resolve, reject) => {
      const sock = net.connect(port, '127.0.0.1', () => {
        sock.write(
          'POST /api/activities HTTP/1.1\r\nHost: x\r\nIdempotency-Key: k\r\nContent-Length: 000000000000000000000000000000500\r\nConnection: close\r\n\r\n',
        );
      });
      let buf = '';
      sock.on('data', (d) => (buf += d));
      sock.on('end', () => resolve(buf.split('\r\n')[0]));
      sock.on('error', reject);
    });
    expect(status).toContain('413');
    expect(h.forwarded).toHaveLength(0);
  });

  it('asks the proxy to cap a chunked submit body (no Content-Length), but not other requests', async () => {
    const seen: (number | undefined)[] = [];
    h = await start({
      maxBodyBytes: 100,
      proxy: (_req, res, opts) => {
        seen.push(opts?.maxBodyBytes);
        res.end('{}');
      },
    });
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('abc'));
        c.close();
      },
    });
    await fetch(`${h.base}/api/activities`, {
      method: 'POST',
      body: stream,
      headers: { 'idempotency-key': 'k' },
      duplex: 'half',
    } as RequestInit);
    await fetch(`${h.base}/api/activities`, { method: 'POST', body: 'abc', headers: { 'idempotency-key': 'k' } });
    await fetch(`${h.base}/api/activities`);
    expect(seen).toEqual([100, undefined, undefined]);
  });

  it('signs for the method and route template (M2)', async () => {
    h = await start();
    await fetch(`${h.base}/api/activities`, { method: 'POST', body: 'x', headers: { 'idempotency-key': 'k' } });
    const f = h.forwarded[0];
    expect(verifyIdentity(KEY, f, { method: 'POST', route: '/api/activities' }).ok).toBe(true);
    expect(verifyIdentity(KEY, f, { method: 'GET', route: '/api/activities' }).ok).toBe(false);
  });

  it('caches the health result for 5 s (L3)', async () => {
    let now = 1000;
    let probes = 0;
    const handler = createGatewayHandler({
      config: {
        activityServiceUrl: new URL('http://a:1'),
        verificationServiceUrl: new URL('http://v:1'),
        signingKey: KEY,
        maxBodyBytes: 1,
      },
      resolver: { resolve: () => null },
      limiter: new RateLimiter({ enabled: false, participantPerMin: 1, submitPerMin: 1, anonIpPerMin: 1 }),
      proxy: () => undefined,
      probe: async () => {
        probes++;
        return true;
      },
      log: () => undefined,
      clock: () => now,
    });
    const server = http.createServer((req, res) => void handler(req, res));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      await fetch(`${base}/api/health`);
      await fetch(`${base}/api/health`);
      expect(probes).toBe(2); // one probe per service (activity, verification), not per request
      now += 5001;
      await fetch(`${base}/api/health`);
      expect(probes).toBe(4);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('checks the Idempotency-Key on POST /api/activities only (FR-015)', async () => {
    h = await start();
    const missing = await fetch(`${h.base}/api/activities`, { method: 'POST', body: 'x' });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ code: 'request.idempotencyKeyMissing' });
    const ok = await fetch(`${h.base}/api/activities`, {
      method: 'POST',
      body: 'x',
      headers: { 'idempotency-key': 'a' },
    });
    expect(ok.status).toBe(200);
    expect((await fetch(`${h.base}/api/activities`)).status).toBe(200); // GET needs none
  });

  it('answers 429 request.rateLimited with Retry-After once the participant limit is used up', async () => {
    h = await start({ limits: { enabled: true, participantPerMin: 2, submitPerMin: 20, anonIpPerMin: 3000 } });
    expect((await fetch(`${h.base}/api/activities`)).status).toBe(200);
    expect((await fetch(`${h.base}/api/activities`)).status).toBe(200);
    const res = await fetch(`${h.base}/api/activities`);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect(await res.json()).toMatchObject({ statusCode: 429, code: 'request.rateLimited' });
    expect(h.forwarded).toHaveLength(2);
  });

  it('throttles distinct participants separately (NFR-036)', async () => {
    let n = 0;
    h = await start({
      resolver: { resolve: () => ({ participantId: `${n++}`.padStart(24, '0') }) },
      limits: { enabled: true, participantPerMin: 1, submitPerMin: 1, anonIpPerMin: 1 },
    });
    for (let i = 0; i < 5; i++) expect((await fetch(`${h.base}/api/activities`)).status).toBe(200);
  });

  it('serves aggregated health: 200 when up, 503 when degraded, no auth needed', async () => {
    let up = true;
    h = await start({ resolver: { resolve: () => null }, probe: async () => up });
    let res = await fetch(`${h.base}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', services: { activity: 'up', verification: 'up' } });
    up = false;
    res = await fetch(`${h.base}/api/health`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'degraded', services: { activity: 'down', verification: 'down' } });
  });

  it('logs method, route template, status, latency and request id only', async () => {
    h = await start();
    const res = await fetch(`${h.base}/api/activities/abc123?status=Accepted`);
    await res.text();
    await fetch(`${h.base}/nope`);
    await new Promise((r) => setTimeout(r, 20));
    expect(h.logs[0]).toEqual({
      method: 'GET',
      route: '/api/activities/:id',
      status: 200,
      latencyMs: expect.any(Number),
      requestId: res.headers.get('x-request-id'),
    });
    expect(JSON.stringify(h.logs)).not.toContain('abc123');
    expect(h.logs[1]).toMatchObject({ route: 'unmatched', status: 404 });
  });

  it('answers 500 server.error when the proxy throws before replying', async () => {
    h = await start({
      proxy: () => {
        throw new Error('boom');
      },
    });
    const res = await fetch(`${h.base}/api/activities`);
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ code: 'server.error' });
  });

  it('a signed request replayed to a service is rejected (ReplayGuard)', async () => {
    h = await start();
    await fetch(`${h.base}/api/activities`);
    const guard = new ReplayGuard();
    const first = verifyIdentity(KEY, h.forwarded[0], { method: 'GET', route: '/api/activities' });
    expect(first.ok && guard.firstUse(first.signature)).toBe(true);
    expect(first.ok && guard.firstUse(first.signature)).toBe(false);
  });
});
