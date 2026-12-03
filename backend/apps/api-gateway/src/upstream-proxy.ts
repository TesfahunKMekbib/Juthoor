import type http from 'node:http';
import https from 'node:https';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { clientAgentOptions } from '../../../libs/common/tls/index.js';
import type { GatewayConfig } from './gateway-config.js';
import { sendError } from './http-reply.js';
import { TOO_LARGE } from './request-checks.js';

const DISCARD_GRACE_MS = 1000;
const DISCARD_MAX_BYTES = 4 * 1024 * 1024;

/** After the 413: read and drop the rest of the body for at most 1 s / 4 MiB, then close the socket (bounded cost). */
function discardThenClose(req: http.IncomingMessage): void {
  let dropped = 0;
  const close = () => req.socket.destroy();
  const timer = setTimeout(close, DISCARD_GRACE_MS);
  timer.unref();
  const done = () => {
    clearTimeout(timer);
    close();
  };
  req.on('data', (chunk: Buffer) => {
    dropped += chunk.length;
    if (dropped > DISCARD_MAX_BYTES) done();
  });
  req.once('end', done);
  req.once('close', () => clearTimeout(timer));
  req.resume();
}

export interface ProxyOptions {
  /** Abort with 413 once more than this many body bytes arrive (requests without a Content-Length). */
  maxBodyBytes?: number;
}
export type ProxyHandler = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
  options?: ProxyOptions,
) => Promise<void> | void;

type ProxyConfig = Pick<GatewayConfig, 'activityServiceUrl' | 'upstreamCa'> &
  Partial<Pick<GatewayConfig, 'upstreamTimeoutMs' | 'requestTimeoutMs'>>;

/**
 * HTTPS upstream agent with the dev CA (T13, NFR-005); hostname verification stays on. Created when the activity
 * service or the health-only verification service URL is https; callers apply it to https targets only.
 */
export function upstreamAgent(
  config: Pick<GatewayConfig, 'activityServiceUrl' | 'upstreamCa'> &
    Partial<Pick<GatewayConfig, 'verificationServiceUrl'>>,
): https.Agent | undefined {
  const anyHttps =
    config.activityServiceUrl.protocol === 'https:' || config.verificationServiceUrl?.protocol === 'https:';
  if (!anyHttps || !config.upstreamCa) return undefined;
  return new https.Agent(clientAgentOptions({ ca: config.upstreamCa }));
}

/**
 * Streaming reverse proxy to the fixed activity-service target (plan section 3). The target comes from configuration
 * only and `router`/`pathRewrite` are not used, so a request cannot choose where it goes (SSRF). The body is piped,
 * never buffered. `xfwd` sets honest X-Forwarded-* after the inbound ones were stripped. Upstream down gives 503
 * `service.unavailable`; an upstream that does not answer within UPSTREAM_TIMEOUT_MS gives 504 `service.timeout`.
 */
export function createUpstreamProxy(config: ProxyConfig): ProxyHandler {
  const agent = config.activityServiceUrl.protocol === 'https:' ? upstreamAgent(config) : undefined;
  const limits = new WeakMap<http.IncomingMessage, number>();
  const timedOut = new WeakSet<http.IncomingMessage>();
  const tooLarge = new WeakSet<http.IncomingMessage>();
  const proxy = createProxyMiddleware({
    target: config.activityServiceUrl.origin,
    changeOrigin: true,
    xfwd: true,
    ...(agent ? { agent } : {}),
    ...(config.upstreamTimeoutMs ? { proxyTimeout: config.upstreamTimeoutMs } : {}),
    ...(config.requestTimeoutMs ? { timeout: config.requestTimeoutMs } : {}),
    on: {
      proxyReq: (proxyReq, req, res) => {
        proxyReq.once('timeout', () => timedOut.add(req));
        const max = limits.get(req);
        if (max === undefined) return;
        // The pipe is attached right after this event, so this listener cannot make the body skip the proxy.
        let seen = 0;
        req.on('data', (chunk: Buffer) => {
          seen += chunk.length;
          if (seen <= max || tooLarge.has(req)) return;
          tooLarge.add(req);
          proxyReq.destroy();
          req.unpipe();
          if (!res.headersSent) {
            // Answer first, then discard (never buffer or forward) what the client is still sending for a short, bounded
            // time. Closing at once with unread request data makes the OS reset the connection, which can destroy the
            // 413 before the client reads it (flaky under load); no `Connection: close` for the same reason.
            res.once('finish', () => discardThenClose(req));
            sendError(res, TOO_LARGE.status, TOO_LARGE.code, TOO_LARGE.message);
          }
        });
      },
      error: (_err, req, res) => {
        const reply = res as http.ServerResponse;
        if (typeof reply.writeHead === 'function' && !reply.headersSent) {
          if (timedOut.has(req)) sendError(reply, 504, 'service.timeout', 'The service took too long to respond.');
          else sendError(reply, 503, 'service.unavailable', 'The service is temporarily unavailable.');
        } else {
          (res as { destroy?: () => void }).destroy?.();
        }
      },
    },
  });
  return (req, res, options) => {
    if (options?.maxBodyBytes !== undefined) limits.set(req, options.maxBodyBytes);
    return proxy(req, res);
  };
}
