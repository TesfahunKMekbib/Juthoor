import {
  MAX_SKEW_MS,
  parseReplayCapacity,
  parseSigningKey,
  PARTICIPANT_HEADER,
  ReplayGuard,
  REQUEST_ID_HEADER,
  SIGNATURE_HEADER,
  signIdentity,
  SigningConfigError,
  TIMESTAMP_HEADER,
  verifyIdentity,
} from './gateway-signing.js';
import { GatewayParticipantResolver } from './gateway-participant.resolver.js';

const KEY = 'gateway-signing-key-0123456789abcdef';
const NOW = 1_800_000_000_000;
const PID = '000000000000000000000d01';
const RID = '6f1c2f0e-5b1a-4c55-9a53-0a1b2c3d4e5f';
const BIND = { method: 'GET', route: '/api/activities' };

function headersFor(over: Record<string, string | undefined> = {}, now = NOW, bind = BIND) {
  const s = signIdentity(KEY, PID, RID, bind, now);
  const h: Record<string, string | undefined> = {
    [PARTICIPANT_HEADER]: s.participantId,
    [REQUEST_ID_HEADER]: s.requestId,
    [TIMESTAMP_HEADER]: s.timestamp,
    [SIGNATURE_HEADER]: s.signature,
    ...over,
  };
  return h;
}

describe('gateway signing (plan section 3, NFR-033)', () => {
  it('accepts a fresh, correct signature', () => {
    const r = verifyIdentity(KEY, headersFor(), BIND, NOW + 1000);
    expect(r).toMatchObject({ ok: true, participantId: PID, requestId: RID });
  });

  it.each([[PARTICIPANT_HEADER], [REQUEST_ID_HEADER], [TIMESTAMP_HEADER], [SIGNATURE_HEADER]])(
    'rejects when %s is missing',
    (name) => {
      expect(verifyIdentity(KEY, headersFor({ [name]: undefined }), BIND, NOW)).toEqual({
        ok: false,
        reason: 'missing',
      });
    },
  );

  it('rejects when there are no headers at all', () => {
    expect(verifyIdentity(KEY, undefined, BIND, NOW)).toEqual({ ok: false, reason: 'missing' });
  });

  it('rejects malformed fields, including ids that could smuggle the "|" separator (L1)', () => {
    const bad = (over: Record<string, string>) => verifyIdentity(KEY, headersFor(over), BIND, NOW);
    expect(bad({ [TIMESTAMP_HEADER]: 'abc' })).toEqual({ ok: false, reason: 'malformed' });
    expect(bad({ [SIGNATURE_HEADER]: 'zz' })).toEqual({ ok: false, reason: 'malformed' });
    expect(bad({ [PARTICIPANT_HEADER]: 'participant-1' })).toEqual({ ok: false, reason: 'malformed' });
    expect(bad({ [PARTICIPANT_HEADER]: `${PID.slice(0, 10)}|x|1|${PID.slice(0, 5)}` })).toMatchObject({
      reason: 'malformed',
    });
    expect(bad({ [REQUEST_ID_HEADER]: 'req-1' })).toEqual({ ok: false, reason: 'malformed' });
  });

  it('rejects a signature made with another key, or over another participant, request id or timestamp', () => {
    const other = signIdentity('x'.repeat(10) + 'abcdefghijklmnopqrstuvwxyz', PID, RID, BIND, NOW);
    expect(verifyIdentity(KEY, headersFor({ [SIGNATURE_HEADER]: other.signature }), BIND, NOW)).toEqual({
      ok: false,
      reason: 'badSignature',
    });
    expect(
      verifyIdentity(KEY, headersFor({ [PARTICIPANT_HEADER]: '000000000000000000000d02' }), BIND, NOW),
    ).toMatchObject({ reason: 'badSignature' });
    expect(verifyIdentity(KEY, headersFor({ [REQUEST_ID_HEADER]: RID.replace('6f', '7f') }), BIND, NOW)).toMatchObject({
      reason: 'badSignature',
    });
    expect(verifyIdentity(KEY, headersFor({ [TIMESTAMP_HEADER]: String(NOW + 1) }), BIND, NOW)).toMatchObject({
      reason: 'badSignature',
    });
  });

  it('is bound to the HTTP method and the route: a captured signature fails elsewhere (M2)', () => {
    const h = headersFor();
    expect(verifyIdentity(KEY, h, { method: 'POST', route: '/api/activities' }, NOW)).toMatchObject({
      reason: 'badSignature',
    });
    expect(verifyIdentity(KEY, h, { method: 'GET', route: '/api/activities/:id' }, NOW)).toMatchObject({
      reason: 'badSignature',
    });
    expect(verifyIdentity(KEY, h, { method: 'get', route: '/api/activities' }, NOW).ok).toBe(true);
  });

  it('rejects expired and future-dated signatures outside the 60 s skew, accepts the boundary', () => {
    expect(verifyIdentity(KEY, headersFor(), BIND, NOW + MAX_SKEW_MS + 1)).toEqual({ ok: false, reason: 'expired' });
    expect(verifyIdentity(KEY, headersFor(), BIND, NOW - MAX_SKEW_MS - 1)).toEqual({ ok: false, reason: 'expired' });
    expect(verifyIdentity(KEY, headersFor(), BIND, NOW + MAX_SKEW_MS).ok).toBe(true);
  });

  it('ReplayGuard allows a signature once, then refuses it until it expires', () => {
    const g = new ReplayGuard(1000);
    expect(g.firstUse('a', NOW)).toBe(true);
    expect(g.firstUse('a', NOW + 10)).toBe(false);
    expect(g.firstUse('b', NOW + 10)).toBe(true);
    expect(g.firstUse('a', NOW + 2000)).toBe(true);
  });

  it('ReplayGuard fails closed when full and reports it', () => {
    let full = 0;
    const onFull = () => full++;
    const g = new ReplayGuard(1000, 2, onFull);
    expect(g.firstUse('a', NOW)).toBe(true);
    expect(g.firstUse('b', NOW)).toBe(true);
    expect(full).toBe(0);
    expect(g.firstUse('c', NOW)).toBe(false);
    expect(full).toBe(1);
  });

  it('parseSigningKey requires 32+ distinct-enough characters and never echoes the value', () => {
    expect(parseSigningKey(` ${KEY} `)).toBe(KEY);
    for (const bad of [undefined, '', 'short-secret-value', 'k'.repeat(40), 'ab'.repeat(20)]) {
      try {
        parseSigningKey(bad);
        throw new Error('should throw');
      } catch (e) {
        expect(e).toBeInstanceOf(SigningConfigError);
        if (bad) expect((e as Error).message).not.toContain(bad);
      }
    }
  });

  it('sizes the replay capacity for 120 s at the configured rate, or takes GATEWAY_REPLAY_CAPACITY', () => {
    expect(parseReplayCapacity({})).toBe(240_000); // 120/min * 120 s * 1,000 participants
    expect(parseReplayCapacity({ RATE_LIMIT_PARTICIPANT_PER_MIN: '60' })).toBe(120_000);
    expect(parseReplayCapacity({ RATE_LIMIT_PARTICIPANT_PER_MIN: 'x' })).toBe(240_000);
    expect(parseReplayCapacity({ GATEWAY_REPLAY_CAPACITY: '500' })).toBe(500);
    expect(() => parseReplayCapacity({ GATEWAY_REPLAY_CAPACITY: '0' })).toThrow(/GATEWAY_REPLAY_CAPACITY/);
    expect(() => parseReplayCapacity({ GATEWAY_REPLAY_CAPACITY: 'many' })).toThrow(SigningConfigError);
  });
});

describe('GatewayParticipantResolver', () => {
  const make = () => new GatewayParticipantResolver(KEY, new ReplayGuard(), () => NOW);
  const req = (headers: Record<string, string | undefined>, method = 'GET', originalUrl = '/api/activities?x=1') => ({
    headers,
    method,
    originalUrl,
  });

  it('resolves a valid signed identity for the signed method and route', () => {
    expect(make().resolve(req(headersFor()))).toEqual({ participantId: PID });
  });

  it('identifies nobody for missing, forged, expired, replayed or re-targeted identity (-> 401 auth.required)', () => {
    const r = make();
    expect(r.resolve({})).toBeNull();
    expect(r.resolve(req(headersFor({ [PARTICIPANT_HEADER]: '000000000000000000000d02' })))).toBeNull();
    expect(r.resolve(req(headersFor({}, NOW - MAX_SKEW_MS - 5000)))).toBeNull();
    expect(r.resolve(req(headersFor(), 'POST'))).toBeNull(); // signed for GET
    expect(r.resolve(req(headersFor(), 'GET', '/api/activities/abc'))).toBeNull(); // signed for the list route
    expect(r.resolve(req(headersFor(), 'GET', '/internal/v1/activities/a/verification-subject'))).toBeNull();
    expect(r.resolve(req(headersFor()))).not.toBeNull();
    expect(r.resolve(req(headersFor()))).toBeNull(); // replay of the same signature
  });
});
