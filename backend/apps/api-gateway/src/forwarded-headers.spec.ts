import { signIdentity } from '../../../libs/common/identity/gateway-signing.js';
import { applyGatewayHeaders, stripUntrustedHeaders } from './forwarded-headers.js';

describe('header stripping and overwrite (plan section 3)', () => {
  const inbound = () => ({
    host: 'api.example',
    'content-type': 'multipart/form-data',
    'idempotency-key': 'k1',
    'x-forwarded-for': '6.6.6.6',
    'x-forwarded-host': 'evil',
    'x-forwarded-proto': 'https',
    forwarded: 'for=6.6.6.6',
    'x-juthoor-participant': 'forged',
    'x-juthoor-signature': 'forged',
    'x-juthoor-timestamp': '1',
    'x-juthoor-service-key': 'steal',
    'x-juthoor-dev-participant': 'true',
    'x-request-id': 'client-chosen',
  });

  it('removes every forwarded, Juthoor and request-id header from the client', () => {
    expect(stripUntrustedHeaders(inbound())).toEqual({
      host: 'api.example',
      'content-type': 'multipart/form-data',
      'idempotency-key': 'k1',
    });
  });

  it('overwrites with the gateway values and the signed identity', () => {
    const id = signIdentity('gateway-signing-key-0123456789abcdef', 'p1', 'rid-1', { method: 'GET', route: '/r' }, 5);
    const out = applyGatewayHeaders(inbound(), 'rid-1', id);
    expect(out['x-request-id']).toBe('rid-1');
    expect(out['x-juthoor-participant']).toBe('p1');
    expect(out['x-juthoor-signature']).toBe(id.signature);
    expect(out['x-juthoor-timestamp']).toBe('5');
    expect(out['x-juthoor-service-key']).toBeUndefined();
    expect(out['x-forwarded-for']).toBeUndefined();
    expect(out['idempotency-key']).toBe('k1');
  });

  it('adds no identity headers when there is no participant, and drops forged ones', () => {
    const out = applyGatewayHeaders(inbound(), 'rid-2', null);
    expect(out['x-request-id']).toBe('rid-2');
    expect(out['x-juthoor-participant']).toBeUndefined();
    expect(out['x-juthoor-signature']).toBeUndefined();
  });
});

describe('hop-by-hop headers (L4)', () => {
  it('strips the standard hop-by-hop set, Proxy-* and every header named in Connection', () => {
    const out = stripUntrustedHeaders({
      host: 'x',
      connection: 'keep-alive, X-Secret-Hop',
      'keep-alive': 'timeout=5',
      upgrade: 'websocket',
      te: 'trailers',
      trailer: 'Expires',
      'proxy-authorization': 'Basic abc',
      'proxy-connection': 'keep-alive',
      'x-secret-hop': '1',
      'transfer-encoding': 'chunked',
      'content-type': 'multipart/form-data',
    });
    expect(out).toEqual({ host: 'x', 'transfer-encoding': 'chunked', 'content-type': 'multipart/form-data' });
  });
});
