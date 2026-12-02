import { ThrottlerStorageService } from '@nestjs/throttler';
import { RateLimiter } from './rate-limiter.js';
import type { RateLimitConfig } from './gateway-config.js';

const cfg: RateLimitConfig = { enabled: true, participantPerMin: 120, submitPerMin: 20, anonIpPerMin: 3000 };

describe('RateLimiter (plan section 3.1, NFR-025 allowed + denied)', () => {
  const stores: ThrottlerStorageService[] = [];
  afterEach(() => stores.splice(0).forEach((s) => s.onApplicationShutdown()));
  const RateLimiterWithStore = class extends RateLimiter {
    constructor(c: RateLimitConfig) {
      const store = new ThrottlerStorageService();
      stores.push(store);
      super(c, store);
    }
  };
  it('allows 120 requests per participant per minute and denies the 121st with a Retry-After', async () => {
    const l = new RateLimiterWithStore(cfg);
    for (let i = 0; i < 120; i++) {
      expect((await l.check({ participantId: 'p1', ip: '10.0.0.1', submit: false })).allowed).toBe(true);
    }
    const denied = await l.check({ participantId: 'p1', ip: '10.0.0.1', submit: false });
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(denied.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  it('does not throttle 250 distinct participants behind one IP (NFR-036)', async () => {
    const l = new RateLimiterWithStore(cfg);
    for (let i = 0; i < 250; i++) {
      for (let j = 0; j < 2; j++) {
        expect((await l.check({ participantId: `p${i}`, ip: '10.0.0.9', submit: true })).allowed).toBe(true);
      }
    }
  });

  it('limits submissions separately at 20 per minute', async () => {
    const l = new RateLimiterWithStore(cfg);
    for (let i = 0; i < 20; i++)
      expect((await l.check({ participantId: 'p', ip: 'i', submit: true })).allowed).toBe(true);
    expect((await l.check({ participantId: 'p', ip: 'i', submit: true })).allowed).toBe(false);
    // a different participant, and reads by the same one, are unaffected
    expect((await l.check({ participantId: 'q', ip: 'i', submit: true })).allowed).toBe(true);
    expect((await l.check({ participantId: 'p', ip: 'i', submit: false })).allowed).toBe(true);
  });

  it('keys requests without a participant by IP only', async () => {
    const l = new RateLimiterWithStore({ ...cfg, anonIpPerMin: 3 });
    for (let i = 0; i < 3; i++)
      expect((await l.check({ participantId: null, ip: '1.1.1.1', submit: false })).allowed).toBe(true);
    expect((await l.check({ participantId: null, ip: '1.1.1.1', submit: false })).allowed).toBe(false);
    expect((await l.check({ participantId: null, ip: '2.2.2.2', submit: false })).allowed).toBe(true);
    // identified requests from the throttled IP still pass
    expect((await l.check({ participantId: 'p', ip: '1.1.1.1', submit: false })).allowed).toBe(true);
  });

  it('allows everything when disabled', async () => {
    const l = new RateLimiterWithStore({ ...cfg, enabled: false, participantPerMin: 1 });
    for (let i = 0; i < 5; i++)
      expect((await l.check({ participantId: 'p', ip: 'i', submit: true })).allowed).toBe(true);
  });

  it('uses timeToBlockExpire for Retry-After when the store reports a block (L6)', async () => {
    const storage = {
      increment: async () => ({ totalHits: 5, timeToExpire: 10, isBlocked: true, timeToBlockExpire: 42 }),
    };
    const l = new RateLimiter(cfg, storage);
    expect(await l.check({ participantId: 'p', ip: 'i', submit: false })).toEqual({
      allowed: false,
      retryAfterSeconds: 42,
    });
  });
});
