import { ThrottlerStorageService } from '@nestjs/throttler';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createCorsPolicy, parseCorsOrigins } from './cors.js';
import { loadGatewayConfig } from './gateway-config.js';
import { createGatewayHandler } from './gateway-handler.js';
import { RateLimiter } from './rate-limiter.js';

const KEY = 'gateway-signing-key-0123456789abcdef';
const ALLOWED = 'http://localhost:8080';
const OTHER = 'https://evil.example';

const problemsFor = (raw: string | undefined, production = false): string[] => {
  const problems: string[] = [];
  parseCorsOrigins(raw, production, problems);
  return problems;
};

describe('CORS_ALLOWED_ORIGINS parsing', () => {
  it('is empty (CORS off) by default', () => {
    expect(parseCorsOrigins(undefined, false, [])).toEqual([]);
    expect(parseCorsOrigins('  ', true, [])).toEqual([]);
  });

  it('accepts exact origins and drops duplicates', () => {
    expect(parseCorsOrigins('http://localhost:8080, http://127.0.0.1:8080,http://localhost:8080', false, [])).toEqual([
      'http://localhost:8080',
      'http://127.0.0.1:8080',
    ]);
  });

  it.each([
    '*',
    'http://*.example.com',
    'http://localhost:8080/',
    'http://localhost:8080/app',
    'localhost:8080',
    'null',
    'ftp://x.example',
    'http://localhost:8080,,http://a.example',
    'http://u:p@localhost:8080',
    'http://localhost:8080?x=1',
  ])('rejects %s', (raw) => {
    const problems = problemsFor(raw);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('CORS_ALLOWED_ORIGINS');
    expect(problems[0]).not.toContain(raw === '*' ? 'xxxx' : raw); // messages name the variable, never the value
  });

  it('allows only https:// origins in production (NFR-005)', () => {
    expect(problemsFor('https://app.example.com', true)).toEqual([]);
    expect(problemsFor('http://app.example.com', true)).toHaveLength(1);
    expect(problemsFor('*', true)).toHaveLength(1);
  });

  it('is enforced by the gateway config: production rejects http:// and *, development accepts localhost', () => {
    const prod = {
      NODE_ENV: 'production',
      ACTIVITY_SERVICE_URL: 'https://activity:3001',
      VERIFICATION_SERVICE_URL: 'https://verification:3002',
      GATEWAY_SIGNING_KEY: KEY,
    };
    expect(() => loadGatewayConfig({ ...prod, CORS_ALLOWED_ORIGINS: 'http://localhost:8080' })).toThrow(
      /CORS_ALLOWED_ORIGINS/,
    );
    expect(() => loadGatewayConfig({ ...prod, CORS_ALLOWED_ORIGINS: '*' })).toThrow(/CORS_ALLOWED_ORIGINS/);
    expect(loadGatewayConfig({ ...prod, CORS_ALLOWED_ORIGINS: 'https://app.example.com' }).corsAllowedOrigins).toEqual([
      'https://app.example.com',
    ]);
    const dev = {
      ...prod,
      NODE_ENV: 'development',
      ACTIVITY_SERVICE_URL: 'http://a:3001',
      VERIFICATION_SERVICE_URL: 'http://v:3002',
    };
    expect(loadGatewayConfig({ ...dev, CORS_ALLOWED_ORIGINS: ALLOWED }).corsAllowedOrigins).toEqual([ALLOWED]);
    expect(loadGatewayConfig(dev).corsAllowedOrigins).toEqual([]);
  });
});

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

async function start(origins: string[], participantPerMin = 120) {
  const storage = new ThrottlerStorageService();
  let proxied = 0;
  const handler = createGatewayHandler({
    healthCacheMs: 0,
    config: {
      activityServiceUrl: new URL('http://activity:3001'),
      verificationServiceUrl: new URL('http://verification:3002'),
      signingKey: KEY,
      maxBodyBytes: 1000,
    },
    resolver: { resolve: () => ({ participantId: '000000000000000000000d01' }) },
    limiter: new RateLimiter({ enabled: true, participantPerMin, submitPerMin: 20, anonIpPerMin: 3000 }, storage),
    proxy: (_req, res) => {
      proxied++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"proxied":true}');
    },
    probe: async () => true,
    log: () => undefined,
    cors: createCorsPolicy(origins),
  });
  const server = http.createServer((req, res) => void handler(req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const call = (method: string, path: string, headers: Record<string, string> = {}) =>
    new Promise<Reply>((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      });
      r.on('error', reject);
      r.end();
    });
  return {
    call,
    proxied: () => proxied,
    close: () =>
      new Promise<void>((r) => {
        storage.onApplicationShutdown();
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

describe('gateway CORS (opt-in allowlist)', () => {
  let h: Awaited<ReturnType<typeof start>>;
  afterEach(async () => h?.close());

  it('adds the CORS headers to a simple request from an allowed origin and echoes that origin, never *', async () => {
    h = await start([ALLOWED]);
    const r = await h.call('GET', '/api/activities', { Origin: ALLOWED });
    expect(r.status).toBe(200);
    expect(r.headers['access-control-allow-origin']).toBe(ALLOWED);
    expect(r.headers['vary']).toContain('Origin');
    expect(r.headers['access-control-expose-headers']).toBe('Retry-After');
    expect(r.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('exposes Retry-After on a 429 so the app can read it', async () => {
    h = await start([ALLOWED], 1);
    await h.call('GET', '/api/activities', { Origin: ALLOWED });
    const r = await h.call('GET', '/api/activities', { Origin: ALLOWED });
    expect(r.status).toBe(429);
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
    expect(r.headers['access-control-allow-origin']).toBe(ALLOWED);
    expect(r.headers['access-control-expose-headers']).toContain('Retry-After');
  });

  it('answers a preflight itself: 204, listed methods and headers only, Max-Age 600, never proxied', async () => {
    h = await start([ALLOWED]);
    const r = await h.call('OPTIONS', '/api/activity-types', {
      Origin: ALLOWED,
      'Access-Control-Request-Method': 'GET',
    });
    expect(r.status).toBe(204);
    expect(r.headers['access-control-allow-origin']).toBe(ALLOWED);
    expect(r.headers['access-control-allow-methods']).toBe('GET, POST');
    expect(r.headers['access-control-allow-headers']).toBe('Content-Type, Idempotency-Key, Accept-Language');
    expect(r.headers['access-control-max-age']).toBe('600');
    expect(r.headers['access-control-allow-credentials']).toBeUndefined();
    expect(r.headers['vary']).toContain('Origin');
    expect(h.proxied()).toBe(0);
  });

  it('answers the multipart POST preflight (content-type + idempotency key) and never forwards it', async () => {
    h = await start([ALLOWED]);
    const r = await h.call('OPTIONS', '/api/activities', {
      Origin: ALLOWED,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type,idempotency-key',
    });
    expect(r.status).toBe(204);
    expect(r.headers['access-control-allow-headers']?.toLowerCase()).toContain('content-type');
    expect(r.headers['access-control-allow-headers']?.toLowerCase()).toContain('idempotency-key');
    expect(h.proxied()).toBe(0);
  });

  it('does not count preflights against the throttle', async () => {
    h = await start([ALLOWED], 1);
    for (let i = 0; i < 5; i++) {
      const p = await h.call('OPTIONS', '/api/activities', { Origin: ALLOWED, 'Access-Control-Request-Method': 'GET' });
      expect(p.status).toBe(204);
    }
    expect((await h.call('GET', '/api/activities', { Origin: ALLOWED })).status).toBe(200);
  });

  it('gives a disallowed origin no CORS headers: simple request handled as today, preflight 403', async () => {
    h = await start([ALLOWED]);
    const simple = await h.call('GET', '/api/activities', { Origin: OTHER });
    expect(simple.status).toBe(200);
    expect(simple.headers['access-control-allow-origin']).toBeUndefined();
    expect(simple.headers['access-control-expose-headers']).toBeUndefined();
    const pre = await h.call('OPTIONS', '/api/activities', { Origin: OTHER, 'Access-Control-Request-Method': 'GET' });
    expect(pre.status).toBe(403);
    expect(pre.headers['access-control-allow-origin']).toBeUndefined();
    expect(pre.headers['access-control-allow-methods']).toBeUndefined();
    expect(h.proxied()).toBe(1);
  });

  it('matches exactly: another port, scheme or case is not allowed', async () => {
    h = await start([ALLOWED]);
    for (const o of [
      'http://localhost:8081',
      'https://localhost:8080',
      'http://LOCALHOST:8080',
      'http://localhost:8080.evil.example',
    ]) {
      const r = await h.call('GET', '/api/activities', { Origin: o });
      expect(r.headers['access-control-allow-origin']).toBeUndefined();
    }
  });

  it('adds no CORS headers without an Origin header', async () => {
    h = await start([ALLOWED]);
    const r = await h.call('GET', '/api/activities');
    expect(r.status).toBe(200);
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('never makes internal or unlisted routes reachable: preflight 404 without allow headers, request still 404', async () => {
    h = await start([ALLOWED]);
    for (const path of [
      '/internal/v1/activities/a/verification-subject',
      '/api/internal/v1/activities/a',
      '/api/auth/login',
    ]) {
      const pre = await h.call('OPTIONS', path, { Origin: ALLOWED, 'Access-Control-Request-Method': 'GET' });
      expect(pre.status).toBe(404);
      expect(pre.headers['access-control-allow-origin']).toBeUndefined();
      const get = await h.call('GET', path, { Origin: ALLOWED });
      expect(get.status).toBe(404);
    }
    const del = await h.call('OPTIONS', '/api/activities/abc', {
      Origin: ALLOWED,
      'Access-Control-Request-Method': 'DELETE',
    });
    expect(del.status).toBe(404);
    expect(del.headers['access-control-allow-methods']).toBeUndefined();
    expect(h.proxied()).toBe(0);
  });

  it('with CORS off (default) sends no CORS headers and OPTIONS is a 404 that is never proxied', async () => {
    h = await start([]);
    const get = await h.call('GET', '/api/activities', { Origin: ALLOWED });
    expect(get.status).toBe(200);
    expect(get.headers['access-control-allow-origin']).toBeUndefined();
    expect(get.headers['vary']).toBeUndefined();
    const pre = await h.call('OPTIONS', '/api/activities', { Origin: ALLOWED, 'Access-Control-Request-Method': 'GET' });
    expect(pre.status).toBe(404);
    expect(pre.headers['access-control-allow-origin']).toBeUndefined();
    expect(h.proxied()).toBe(1);
  });
});
