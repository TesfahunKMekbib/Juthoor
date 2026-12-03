import { matchRoute, pathOf } from './route-allowlist.js';

describe('route allowlist (plan section 3)', () => {
  it.each([
    ['GET', '/api/activity-types', '/api/activity-types', true, false],
    ['GET', '/api/activity-types/abc123', '/api/activity-types/:id', true, false],
    ['POST', '/api/activities', '/api/activities', false, true],
    ['GET', '/api/activities?status=Accepted', '/api/activities', false, false],
    ['GET', '/api/activities/abc', '/api/activities/:id', false, false],
    ['GET', '/api/activities/abc/photos/def', '/api/activities/:id/photos/:photoId', false, false],
    ['get', '/api/activities/abc', '/api/activities/:id', false, false],
  ])('routes %s %s to activity-service', (method, url, template, isPublic, submit) => {
    expect(matchRoute(method, url)).toEqual({ upstream: 'activity', template, public: isPublic, submit });
  });

  it.each([
    ['GET', '/'],
    ['GET', '/health'],
    ['GET', '/api'],
    ['GET', '/api/auth/login'],
    ['POST', '/api/auth/login'],
    ['GET', '/internal/v1/activities/abc/verification-subject'],
    ['GET', '/api/internal/v1/activities/abc/verification-subject'],
    ['GET', '/api/INTERNAL/v1/activities'],
    ['DELETE', '/api/activities/abc'],
    ['PUT', '/api/activities'],
    ['POST', '/api/activity-types'],
    ['POST', '/api/activities/abc'],
    ['GET', '/api/activities/'],
    ['GET', '/api/activities/abc/photos'],
    ['GET', '/api/activities/abc/other'],
    ['GET', '/api/activities/../internal/v1/x'],
    ['GET', '/api/activities/%2e%2e/internal'],
    ['GET', '/api/activities/a%2fb'],
    ['GET', '/api/activities//abc'],
    ['GET', '/api/activities\\abc'],
    ['GET', 'http://evil.example/api/activities'],
  ])('answers 404 for %s %s', (method, url) => {
    expect(matchRoute(method, url)).toBeNull();
  });

  it('pathOf drops the query and fragment', () => {
    expect(pathOf('/a?b=1')).toBe('/a');
    expect(pathOf('/a#x')).toBe('/a');
    expect(pathOf('/a')).toBe('/a');
  });
});
