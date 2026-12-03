import {
  PARTICIPANT_HEADER,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  REQUEST_ID_HEADER,
  type SignedIdentity,
} from '../../../libs/common/identity/gateway-signing.js';

/** Hop-by-hop headers (RFC 9110 section 7.6.1) are never forwarded; names listed in `Connection` go too. */
const HOP_BY_HOP = new Set(['connection', 'upgrade', 'keep-alive', 'te', 'trailer']);

type Headers = Record<string, string | string[] | undefined>;

/**
 * Removes every client-supplied `X-Forwarded-*`, `Forwarded`, `X-Juthoor-*` (identity, signature, service key,
 * dev marker), `X-Request-Id`, hop-by-hop and `Proxy-*` headers, so nothing a client sends can be mistaken for gateway-set data (plan section 3).
 * Mutates and returns `headers` (Node lower-cases incoming names).
 */
export function stripUntrustedHeaders(headers: Headers): Headers {
  const connection = headers['connection'];
  const listed = (Array.isArray(connection) ? connection.join(',') : (connection ?? ''))
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  for (const name of Object.keys(headers)) {
    const n = name.toLowerCase();
    if (
      n.startsWith('x-forwarded-') ||
      n.startsWith('x-juthoor-') ||
      n.startsWith('proxy-') ||
      n === 'forwarded' ||
      n === REQUEST_ID_HEADER ||
      HOP_BY_HOP.has(n) ||
      listed.includes(n)
    ) {
      delete headers[name];
    }
  }
  return headers;
}

/** Writes the gateway's own headers after stripping: request id, and the signed identity when there is one. */
export function applyGatewayHeaders(headers: Headers, requestId: string, identity: SignedIdentity | null): Headers {
  stripUntrustedHeaders(headers);
  headers[REQUEST_ID_HEADER] = requestId;
  if (identity) {
    headers[PARTICIPANT_HEADER] = identity.participantId;
    headers[TIMESTAMP_HEADER] = identity.timestamp;
    headers[SIGNATURE_HEADER] = identity.signature;
  }
  return headers;
}
