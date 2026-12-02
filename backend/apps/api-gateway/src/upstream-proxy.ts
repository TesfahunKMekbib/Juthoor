import type http from 'node:http';
import https from 'node:https';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { clientAgentOptions } from '../../../libs/common/tls/index.js';
import type { GatewayConfig } from './gateway-config.js';
import { sendError } from './http-reply.js';
import { TOO_LARGE } from './request-checks.js';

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

/** HTTPS upstream agent with the dev CA (T13, NFR-005); hostname verification stays on. */
export function upstreamAgent(
  config: Pick<GatewayConfig, 'activityServiceUrl' | 'upstreamCa'>,
): https.Agent | undefined {
  if (config.activityServiceUrl.protocol !== 'https:' || !config.upstreamCa) return undefined;
  return new https.Agent(clientAgentOptions({ ca: config.upstreamCa }));
}

/**
 * Streaming reverse proxy to the fixed activity-service target (plan section 3). The target comes from configuration
 * only and `router`/`pathRewrite` are not used, so a request cannot choose where it goes (SSRF). The body is piped,
 * never buffered. `xfwd` sets honest X-Forwarded-* after the inbound ones were stripped. Upstream down gives 503
 * `service.unavailable`; an upstream that does not answer within UPSTREAM_TIMEOUT_MS gives 504 `service.timeout`.
 */
export function createUpstreamProxy(config: ProxyConfig): ProxyHandler {
  const agent = upstreamAgent(config);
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
          if (!res.headersSent) {
            res.once('finish', () => req.socket.destroy());
            sendError(res, TOO_LARGE.status, TOO_LARGE.code, TOO_LARGE.message, { Connection: 'close' });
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
