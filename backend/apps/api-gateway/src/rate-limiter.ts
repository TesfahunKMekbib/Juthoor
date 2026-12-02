import { ThrottlerStorageService } from '@nestjs/throttler';
import type { RateLimitConfig } from './gateway-config.js';

export interface RateDecision {
  allowed: boolean;
  /** Seconds until the client may retry (for `Retry-After`); 0 when allowed. */
  retryAfterSeconds: number;
}

export interface RateSubject {
  participantId: string | null;
  ip: string;
  submit: boolean;
}

const WINDOW_MS = 60_000;

/**
 * Throttling on the `@nestjs/throttler` in-memory store (plan section 3.1). Keyed by participant; by IP only when
 * there is no participant (NFR-036: no per-IP limit on identified requests; NFR-027/035: no global cap).
 * The store is per instance; a shared store is needed before a second gateway runs (Q-F9).
 */
export class RateLimiter {
  constructor(
    private readonly config: RateLimitConfig,
    private readonly storage: Pick<ThrottlerStorageService, 'increment'> = new ThrottlerStorageService(),
  ) {}

  async check(subject: RateSubject): Promise<RateDecision> {
    if (!this.config.enabled) return { allowed: true, retryAfterSeconds: 0 };
    const buckets: { key: string; name: string; limit: number }[] = subject.participantId
      ? [{ key: `p:${subject.participantId}`, name: 'participant', limit: this.config.participantPerMin }]
      : [{ key: `ip:${subject.ip}`, name: 'anon-ip', limit: this.config.anonIpPerMin }];
    if (subject.participantId && subject.submit) {
      buckets.push({ key: `s:${subject.participantId}`, name: 'submit', limit: this.config.submitPerMin });
    }
    let retry = 0;
    for (const b of buckets) {
      const rec = await this.storage.increment(b.key, WINDOW_MS, b.limit, 0, b.name);
      if (rec.isBlocked || rec.totalHits > b.limit) {
        const wait = rec.isBlocked && rec.timeToBlockExpire > 0 ? rec.timeToBlockExpire : rec.timeToExpire;
        retry = Math.max(retry, wait, 1);
      }
    }
    return { allowed: retry === 0, retryAfterSeconds: retry };
  }
}
