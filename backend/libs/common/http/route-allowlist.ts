/**
 * Public routes the gateway forwards (plan section 3). Everything else is 404 `resource.notFound`; `/internal/**`
 * is never routed. Pure. Route templates are used for logs and the rate-limit bucket (no IDs, NFR-007).
 */
export type Upstream = 'activity';

export interface RouteMatch {
  upstream: Upstream;
  /** Template for logs, e.g. `/api/activities/:id`. */
  template: string;
  /** Public routes need no participant (activity type catalogue, FR-009). */
  public: boolean;
  /** `POST /api/activities`: the stricter submit bucket, size cap and idempotency key apply. */
  submit: boolean;
}

const SEGMENT = '[^/?#]+';
const RULES: { method: string; pattern: RegExp; match: RouteMatch }[] = [
  {
    method: 'GET',
    pattern: /^\/api\/activity-types$/,
    match: { upstream: 'activity', template: '/api/activity-types', public: true, submit: false },
  },
  {
    method: 'GET',
    pattern: new RegExp(`^/api/activity-types/${SEGMENT}$`),
    match: { upstream: 'activity', template: '/api/activity-types/:id', public: true, submit: false },
  },
  {
    method: 'POST',
    pattern: /^\/api\/activities$/,
    match: { upstream: 'activity', template: '/api/activities', public: false, submit: true },
  },
  {
    method: 'GET',
    pattern: /^\/api\/activities$/,
    match: { upstream: 'activity', template: '/api/activities', public: false, submit: false },
  },
  {
    method: 'GET',
    pattern: new RegExp(`^/api/activities/${SEGMENT}$`),
    match: { upstream: 'activity', template: '/api/activities/:id', public: false, submit: false },
  },
  {
    method: 'GET',
    pattern: new RegExp(`^/api/activities/${SEGMENT}/photos/${SEGMENT}$`),
    match: { upstream: 'activity', template: '/api/activities/:id/photos/:photoId', public: false, submit: false },
  },
];

/** Splits a request URL into its path (no query) for matching. */
export function pathOf(url: string): string {
  const q = url.search(/[?#]/);
  return q === -1 ? url : url.slice(0, q);
}

/**
 * The match for `method` + URL, or null. The path must already be in the form the upstream will see: a path holding
 * `%2f`, a backslash, a dot segment or a doubled slash is rejected so no encoding trick can step outside the table.
 */
export function matchRoute(method: string, url: string): RouteMatch | null {
  const path = pathOf(url);
  if (/%2f|%2e|%5c|\\|\/\.{1,2}(\/|$)|\/\//i.test(path)) return null;
  const m = method.toUpperCase();
  for (const rule of RULES) {
    if (rule.method === m && rule.pattern.test(path)) return rule.match;
  }
  return null;
}
