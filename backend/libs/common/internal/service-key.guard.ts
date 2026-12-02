import { type CanActivate, type ExecutionContext, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { SERVICE_KEY_HEADER } from '../../contracts/index.js';

export const INTERNAL_SERVICE_KEY = Symbol('INTERNAL_SERVICE_KEY');
export const MIN_SERVICE_KEY_LENGTH = 32;

const digest = (s: string): Buffer => createHash('sha256').update(s).digest();

/** Constant-time comparison: both sides are hashed first, so length differences leak nothing. */
export function serviceKeyMatches(expected: string, given: unknown): boolean {
  if (typeof given !== 'string') return false;
  return timingSafeEqual(digest(expected), digest(given));
}

/**
 * Guards `/internal/**` with the shared INTERNAL_SERVICE_KEY (plan section 7, NFR-033). Fails closed: a missing or
 * short configured key denies everything. Never logs the key or the given value.
 */
@Injectable()
export class ServiceKeyGuard implements CanActivate {
  constructor(@Inject(INTERNAL_SERVICE_KEY) private readonly key: string | undefined) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{ headers?: Record<string, unknown> }>();
    const ok =
      typeof this.key === 'string' &&
      this.key.length >= MIN_SERVICE_KEY_LENGTH &&
      serviceKeyMatches(this.key, req.headers?.[SERVICE_KEY_HEADER]);
    if (!ok)
      throw new UnauthorizedException({ code: 'auth.serviceKeyInvalid', message: 'Invalid service credentials' });
    return true;
  }
}
