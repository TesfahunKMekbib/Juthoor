import { checkContentLength, checkIdempotencyKey, hasNoContentLength } from './request-checks.js';

describe('coarse request checks (plan section 3, FR-015, FR-021)', () => {
  it('Content-Length over the cap is 413 upload.tooLarge; at the cap it passes', () => {
    expect(checkContentLength('1001', 1000)).toEqual({
      status: 413,
      code: 'upload.tooLarge',
      message: expect.any(String),
    });
    expect(checkContentLength('1000', 1000)).toBeNull();
  });

  it('compares any digit string numerically: leading zeros and huge values are caught (M1)', () => {
    expect(checkContentLength('0000000000000000000000000000000500', 100)).toMatchObject({ status: 413 });
    expect(checkContentLength('0000000000000000000000000000000050', 100)).toBeNull();
    expect(checkContentLength('9'.repeat(400), 100)).toMatchObject({ status: 413 });
  });

  it('only a missing Content-Length needs the streaming cap', () => {
    expect(hasNoContentLength(undefined)).toBe(true);
    expect(hasNoContentLength('10')).toBe(false);
  });

  it('a missing or invalid Content-Length is left to the service limits', () => {
    expect(checkContentLength(undefined, 10)).toBeNull();
    expect(checkContentLength('abc', 10)).toBeNull();
    expect(checkContentLength(['1'], 10)).toBeNull();
  });

  it('the Idempotency-Key must be present, non-blank and at most 100 characters', () => {
    expect(checkIdempotencyKey(undefined)).toMatchObject({ status: 400, code: 'request.idempotencyKeyMissing' });
    expect(checkIdempotencyKey('   ')).toMatchObject({ code: 'request.idempotencyKeyMissing' });
    expect(checkIdempotencyKey('x'.repeat(101))).toMatchObject({ status: 400, code: 'request.malformed' });
    expect(checkIdempotencyKey('x'.repeat(100))).toBeNull();
    expect(checkIdempotencyKey('abc')).toBeNull();
  });
});
