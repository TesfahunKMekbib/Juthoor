import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createUpstreamProxy, upstreamAgent } from './upstream-proxy.js';

const listen = (server: http.Server) =>
  new Promise<number>((r) => server.listen(0, '127.0.0.1', () => r((server.address() as AddressInfo).port)));

describe('upstream proxy (plan section 3)', () => {
  const servers: http.Server[] = [];
  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map(
        (s) =>
          new Promise<void>((r) => {
            s.closeAllConnections();
            s.close(() => r());
          }),
      ),
    );
  });

  const front = async (target: string, maxBodyBytes?: number) => {
    const proxy = createUpstreamProxy({ activityServiceUrl: new URL(target) });
    const s = http.createServer((req, res) => void proxy(req, res, maxBodyBytes ? { maxBodyBytes } : undefined));
    servers.push(s);
    return `http://127.0.0.1:${await listen(s)}`;
  };

  it('streams request and response to the fixed target, ignoring any absolute URL or Host the client sends', async () => {
    const seen: { url?: string; host?: string; xff?: string; body: string }[] = [];
    const upstream = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        seen.push({
          url: req.url,
          host: req.headers.host,
          xff: req.headers['x-forwarded-for'] as string,
          body: Buffer.concat(chunks).toString(),
        });
        res.writeHead(201, { 'cache-control': 'private, no-store', 'content-type': 'application/json' });
        res.end('{"ok":1}');
      });
    });
    servers.push(upstream);
    const upPort = await listen(upstream);
    const base = await front(`http://127.0.0.1:${upPort}`);
    const res = await fetch(`${base}/api/activities`, {
      method: 'POST',
      body: 'payload',
      headers: { host: 'evil.example' },
    });
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await res.json()).toEqual({ ok: 1 });
    expect(seen[0]).toMatchObject({ url: '/api/activities', host: `127.0.0.1:${upPort}`, body: 'payload' });
    expect(seen[0].xff).toBeDefined();
  });

  it('answers 503 service.unavailable when the upstream is down', async () => {
    const base = await front('http://127.0.0.1:1');
    const res = await fetch(`${base}/api/activities`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      statusCode: 503,
      code: 'service.unavailable',
      message: expect.any(String),
    });
  });

  it('aborts a chunked body over the cap with 413 upload.tooLarge and stops the upstream (M1)', async () => {
    let upstreamBytes = 0;
    const upstream = http.createServer((req, res) => {
      req.on('data', (c: Buffer) => (upstreamBytes += c.length));
      req.on('error', () => undefined);
      req.on('end', () => res.end('{}'));
    });
    servers.push(upstream);
    const upPort = await listen(upstream);
    const base = await front(`http://127.0.0.1:${upPort}`, 1000);
    const chunk = new Uint8Array(500);
    let sent = 0;
    const body = new ReadableStream({
      pull(c) {
        if (sent++ >= 20) c.close();
        else c.enqueue(chunk);
      },
    });
    const res = await fetch(`${base}/api/activities`, { method: 'POST', body, duplex: 'half' } as RequestInit);
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ code: 'upload.tooLarge' });
    expect(upstreamBytes).toBeLessThan(10_000);
  });

  it('lets a chunked body under the cap through intact', async () => {
    let got = 0;
    const upstream = http.createServer((req, res) => {
      req.on('data', (c: Buffer) => (got += c.length));
      req.on('end', () => res.end('{}'));
    });
    servers.push(upstream);
    const base = await front(`http://127.0.0.1:${await listen(upstream)}`, 100_000);
    const body = new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array(3000));
        c.enqueue(new Uint8Array(3000));
        c.close();
      },
    });
    const res = await fetch(`${base}/x`, { method: 'POST', body, duplex: 'half' } as RequestInit);
    expect(res.status).toBe(200);
    expect(got).toBe(6000);
  });

  it('answers 504 service.timeout when the upstream does not answer in time (L5)', async () => {
    const upstream = http.createServer(() => undefined);
    servers.push(upstream);
    const proxy = createUpstreamProxy({
      activityServiceUrl: new URL(`http://127.0.0.1:${await listen(upstream)}`),
      upstreamTimeoutMs: 200,
    });
    const s = http.createServer((req, res) => void proxy(req, res));
    servers.push(s);
    const base = `http://127.0.0.1:${await listen(s)}`;
    const res = await fetch(`${base}/api/activities`);
    expect(res.status).toBe(504);
    expect(await res.json()).toMatchObject({ statusCode: 504, code: 'service.timeout' });
  });

  it('uses an https agent with the CA (TLS >= 1.2, verification on) only for an https upstream', () => {
    const ca = Buffer.from('CA');
    expect(upstreamAgent({ activityServiceUrl: new URL('http://a:1'), upstreamCa: ca })).toBeUndefined();
    expect(upstreamAgent({ activityServiceUrl: new URL('https://a:1') })).toBeUndefined();
    // the health-only verification URL alone can need the CA too
    expect(
      upstreamAgent({
        activityServiceUrl: new URL('http://a:1'),
        verificationServiceUrl: new URL('https://v:1'),
        upstreamCa: ca,
      }),
    ).toBeDefined();
    const agent = upstreamAgent({ activityServiceUrl: new URL('https://a:1'), upstreamCa: ca });
    expect(agent?.options).toMatchObject({ ca, minVersion: 'TLSv1.2', rejectUnauthorized: true });
  });
});
