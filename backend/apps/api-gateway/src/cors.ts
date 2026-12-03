import type http from 'node:http';
import { matchRoute, pathOf } from '../../../libs/common/http/route-allowlist.js';
import { HEALTH_PATH } from './health-path.js';
import { sendError } from './http-reply.js';

/**
 * Opt-in, strict CORS for browser clients (the Flutter web app runs on another origin). Off unless
 * `CORS_ALLOWED_ORIGINS` lists exact origins. Exact string match on `Origin`; the matching origin is echoed (never
 * `*`); no credentials header (the app sends no cookies). Pure apart from reading/writing the request and response.
 */
export const CORS_ENV = 'CORS_ALLOWED_ORIGINS';
/** Only the methods the public route allowlist uses (`route-allowlist.ts`): reads and the submission POST. */
export const CORS_ALLOWED_METHODS = ['GET', 'POST'] as const;
/** Only what the Flutter client sends: multipart `Content-Type`, `Idempotency-Key` (FR-015), `Accept-Language`. */
export const CORS_ALLOWED_HEADERS = ['Content-Type', 'Idempotency-Key', 'Accept-Language'] as const;
/** Response headers the client reads cross-origin: `Retry-After` on 429. */
export const CORS_EXPOSED_HEADERS = ['Retry-After'] as const;
export const CORS_MAX_AGE_SECONDS = 600;

/**
 * Parses and validates the list; messages name the variable, never the value. Every entry must be exactly
 * `scheme://host[:port]` (no `*`, path, query, trailing slash or credentials); production allows `https:` only.
 */
export function parseCorsOrigins(raw: string | undefined, production: boolean, problems: string[]): string[] {
  const text = (raw ?? '').trim();
  if (text === '') return [];
  const origins: string[] = [];
  for (const part of text.split(',')) {
    const entry = part.trim();
    let ok: boolean;
    try {
      const url = new URL(entry);
      const schemeOk = production ? url.protocol === 'https:' : url.protocol === 'http:' || url.protocol === 'https:';
      ok = entry !== '' && schemeOk && url.origin === entry && url.hostname !== '' && !entry.includes('*');
    } catch {
      ok = false;
    }
    if (!ok) {
      problems.push(
        `${CORS_ENV} must be a comma-separated list of exact origins (scheme://host[:port], no *, path or trailing slash)` +
          (production ? ' and only https:// origins in production' : ''),
      );
      return [];
    }
    if (!origins.includes(entry)) origins.push(entry);
  }
  return origins;
}

export interface CorsPolicy {
  /**
   * Call first for every request. Adds the CORS response headers for an allowed `Origin`; answers a preflight itself
   * and returns true (the request is finished and never reaches routing, throttling or the proxy).
   */
  handle(req: http.IncomingMessage, res: http.ServerResponse): boolean;
}

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

export function createCorsPolicy(allowed: readonly string[]): CorsPolicy | undefined {
  if (allowed.length === 0) return undefined;
  const allow = new Set(allowed);
  return {
    handle(req, res) {
      res.setHeader('Vary', 'Origin'); // the answer depends on Origin, whatever it is
      const origin = one(req.headers.origin);
      if (origin === undefined) return false;
      const method = (req.method ?? 'GET').toUpperCase();
      const requested = one(req.headers['access-control-request-method'])?.toUpperCase();
      const preflight = method === 'OPTIONS' && requested !== undefined;
      const permitted = allow.has(origin);

      if (!preflight) {
        if (permitted) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Access-Control-Expose-Headers', CORS_EXPOSED_HEADERS.join(', '));
        }
        return false; // handled exactly as without CORS (allowlist, auth, ...)
      }

      // Preflight: only for a listed origin, a method of the public allowlist and a path that exists on it.
      const path = req.url ?? '/';
      const known =
        (requested === 'GET' && pathOf(path) === HEALTH_PATH) ||
        (requested !== undefined && matchRoute(requested, path) !== null);
      if (!permitted) {
        sendError(res, 403, 'cors.originNotAllowed', 'Origin not allowed');
        return true;
      }
      if (!known || !(CORS_ALLOWED_METHODS as readonly string[]).includes(requested)) {
        sendError(res, 404, 'resource.notFound', 'Not found'); // same answer as any route outside the allowlist
        return true;
      }
      res.writeHead(204, {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': CORS_ALLOWED_METHODS.join(', '),
        'Access-Control-Allow-Headers': CORS_ALLOWED_HEADERS.join(', '),
        'Access-Control-Max-Age': String(CORS_MAX_AGE_SECONDS),
        'Cache-Control': 'private, no-store',
        'Content-Length': '0',
        Vary: 'Origin',
      });
      res.end();
      return true;
    },
  };
}
