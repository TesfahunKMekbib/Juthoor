import { randomUUID } from 'node:crypto';
import type http from 'node:http';
import type { ParticipantResolver } from '../../../libs/common/identity/participant.js';
import { signIdentity } from '../../../libs/common/identity/gateway-signing.js';
import type { GatewayConfig } from './gateway-config.js';
import { applyGatewayHeaders } from './forwarded-headers.js';
import { HEALTH_PATH } from './health-path.js';
import type { CorsPolicy } from './cors.js';
import { aggregateHealth, type HealthProbe, type HealthReport } from './health.js';
import { sendError, sendJson } from './http-reply.js';
import type { RateLimiter } from './rate-limiter.js';
import { checkContentLength, checkIdempotencyKey, hasNoContentLength } from './request-checks.js';
import { matchRoute, pathOf } from '../../../libs/common/http/route-allowlist.js';
import type { ProxyHandler } from './upstream-proxy.js';

export interface AccessLogEntry {
  method: string;
  route: string;
  status: number;
  latencyMs: number;
  requestId: string;
}

export interface GatewayDeps {
  config: Pick<GatewayConfig, 'activityServiceUrl' | 'verificationServiceUrl' | 'signingKey' | 'maxBodyBytes'>;
  /** How long a health result is reused (default 5 s), so unauthenticated polling cannot hammer the services. */
  healthCacheMs?: number;
  resolver: ParticipantResolver;
  limiter: RateLimiter;
  proxy: ProxyHandler;
  probe: HealthProbe;
  /** Opt-in CORS (CORS_ALLOWED_ORIGINS); absent = no CORS headers, OPTIONS answered by the allowlist (404). */
  cors?: CorsPolicy | undefined;
  /** Receives method, route template, status, latency and request id only: no bodies, IDs or coordinates. */
  log: (entry: AccessLogEntry) => void;
  clock?: () => number;
  newRequestId?: () => string;
}

export { HEALTH_PATH };
const NOT_FOUND = { status: 404, code: 'resource.notFound', message: 'Not found' } as const;

/**
 * The gateway request pipeline (plan section 3): request id and access log, health, allowlist (404), participant
 * resolution (ADR-0010 seam), throttle, auth, coarse checks, header strip + sign, streaming proxy.
 * Express-style so it is mounted with `app.use` (it never sees a parsed body: body parsing is off).
 */
export function createGatewayHandler(deps: GatewayDeps) {
  const clock = deps.clock ?? Date.now;
  const newId = deps.newRequestId ?? randomUUID;
  const healthTtl = deps.healthCacheMs ?? 5000;
  let healthCache: { until: number; pending: Promise<HealthReport> } | undefined;
  const health = (): Promise<HealthReport> => {
    const now = clock();
    if (!healthCache || healthCache.until <= now) {
      const pending = aggregateHealth(
        [
          { name: 'activity', url: deps.config.activityServiceUrl },
          { name: 'verification', url: deps.config.verificationServiceUrl },
        ],
        deps.probe,
      );
      healthCache = { until: now + healthTtl, pending };
      pending.catch(() => (healthCache = undefined));
    }
    return healthCache.pending;
  };
  return async function gatewayHandler(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const requestId = newId();
    const started = clock();
    const method = (req.method ?? 'GET').toUpperCase();
    const url = req.url ?? '/';
    const isHealth = method === 'GET' && pathOf(url) === HEALTH_PATH;
    const route = isHealth ? HEALTH_PATH : (matchRoute(method, url)?.template ?? 'unmatched');
    res.setHeader('X-Request-Id', requestId);
    res.once('finish', () =>
      deps.log({ method, route, status: res.statusCode, latencyMs: clock() - started, requestId }),
    );
    // CORS first: a preflight is answered here, before health, the allowlist, the throttle and the proxy.
    if (deps.cors?.handle(req, res)) return;
    const reject = (r: { status: number; code: string; message: string }, headers?: Record<string, string>) =>
      sendError(res, r.status, r.code, r.message, headers);

    try {
      if (isHealth) {
        const report = await health();
        sendJson(res, report.status === 'ok' ? 200 : 503, report);
        return;
      }
      const match = matchRoute(method, url);
      if (!match) return reject(NOT_FOUND);

      const participant = deps.resolver.resolve({ headers: req.headers });
      const decision = await deps.limiter.check({
        participantId: participant?.participantId ?? null,
        ip: req.socket.remoteAddress ?? 'unknown',
        submit: match.submit,
      });
      if (!decision.allowed) {
        return reject(
          { status: 429, code: 'request.rateLimited', message: 'Too many requests. Please try again shortly.' },
          { 'Retry-After': String(decision.retryAfterSeconds) },
        );
      }
      if (!match.public && !participant) {
        return reject({ status: 401, code: 'auth.required', message: 'Authentication required' });
      }
      if (match.submit) {
        const tooLarge = checkContentLength(req.headers['content-length'], deps.config.maxBodyBytes);
        if (tooLarge) return reject(tooLarge);
        const badKey = checkIdempotencyKey(req.headers['idempotency-key']);
        if (badKey) return reject(badKey);
      }
      const identity = participant
        ? signIdentity(
            deps.config.signingKey,
            participant.participantId,
            requestId,
            { method, route: match.template },
            clock(),
          )
        : null;
      applyGatewayHeaders(req.headers, requestId, identity);
      const capChunked = match.submit && hasNoContentLength(req.headers['content-length']);
      await deps.proxy(req, res, capChunked ? { maxBodyBytes: deps.config.maxBodyBytes } : undefined);
    } catch {
      if (!res.headersSent) reject({ status: 500, code: 'server.error', message: 'Something went wrong' });
      else res.destroy();
    }
  };
}
