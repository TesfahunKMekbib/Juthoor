import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { SERVICE_KEY_HEADER } from '../../contracts/index.js';
import { MIN_SERVICE_KEY_LENGTH, ServiceKeyGuard, serviceKeyMatches } from './service-key.guard.js';

const KEY = 'k'.repeat(MIN_SERVICE_KEY_LENGTH);
const ctx = (headers: Record<string, unknown>) =>
  ({ switchToHttp: () => ({ getRequest: () => ({ headers }) }) }) as unknown as ExecutionContext;

describe('ServiceKeyGuard (plan section 7, NFR-033)', () => {
  it('allows the exact key', () => {
    expect(new ServiceKeyGuard(KEY).canActivate(ctx({ [SERVICE_KEY_HEADER]: KEY }))).toBe(true);
  });

  it.each([
    ['no header', {}],
    ['wrong key', { [SERVICE_KEY_HEADER]: 'x'.repeat(MIN_SERVICE_KEY_LENGTH) }],
    ['a prefix of the key', { [SERVICE_KEY_HEADER]: KEY.slice(0, -1) }],
    ['a longer key', { [SERVICE_KEY_HEADER]: `${KEY}k` }],
    ['an array value', { [SERVICE_KEY_HEADER]: [KEY] }],
    ['a participant header only', { 'x-juthoor-dev-participant': 'p1', authorization: `Bearer ${KEY}` }],
  ])('denies %s with 401 auth.serviceKeyInvalid', (_name, headers) => {
    const guard = new ServiceKeyGuard(KEY);
    try {
      guard.canActivate(ctx(headers));
      throw new Error('should have been denied');
    } catch (e) {
      expect(e).toBeInstanceOf(UnauthorizedException);
      expect((e as UnauthorizedException).getResponse()).toMatchObject({ code: 'auth.serviceKeyInvalid' });
    }
  });

  it('fails closed when the configured key is missing or too short, even for a matching header', () => {
    for (const key of [undefined, '', 'short']) {
      expect(() => new ServiceKeyGuard(key).canActivate(ctx({ [SERVICE_KEY_HEADER]: key ?? '' }))).toThrow(
        UnauthorizedException,
      );
    }
  });

  it('never echoes either key in the error', () => {
    try {
      new ServiceKeyGuard(KEY).canActivate(ctx({ [SERVICE_KEY_HEADER]: 'secret-guess' }));
    } catch (e) {
      expect(JSON.stringify((e as UnauthorizedException).getResponse())).not.toMatch(/secret-guess|kkkk/);
    }
  });

  it('serviceKeyMatches compares without length shortcuts', () => {
    expect(serviceKeyMatches('abc', 'abc')).toBe(true);
    expect(serviceKeyMatches('abc', 'abd')).toBe(false);
    expect(serviceKeyMatches('abc', undefined)).toBe(false);
  });
});
