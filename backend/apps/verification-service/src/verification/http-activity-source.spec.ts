import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SERVICE_KEY_HEADER, type VerificationSubjectDto } from '../../../../libs/contracts/index.js';
import { InMemoryActivitySource } from './activity-source.js';
import { HttpActivitySource, InternalApiError } from './http-activity-source.js';

const KEY = 'k'.repeat(40);
const A = 'a'.repeat(24);
const P = 'b'.repeat(24);
const subject: VerificationSubjectDto = {
  id: A,
  status: 'submitted',
  description: 'd',
  doneAt: '2026-11-24T00:00:00.000Z',
  answers: {},
  amount: null,
  emirate: 'Dubai',
  photos: [{ id: P, kind: 'photo', mimeType: 'image/jpeg' }],
  type: { code: 'T', category: 'other', descriptionEn: 'x', neededKinds: [] },
};

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
let server: Server;
let handler: Handler;
const seen: { url?: string; key?: string | string[] }[] = [];
const source = (over: Partial<ConstructorParameters<typeof HttpActivitySource>[0]> = {}) =>
  new HttpActivitySource({
    baseUrl: () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    serviceKey: KEY,
    ...over,
  });

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push({ url: req.url, key: req.headers[SERVICE_KEY_HEADER] });
    handler(req, res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
});
beforeEach(() => {
  seen.length = 0;
});

const json =
  (status: number, body: unknown): Handler =>
  (_q, res) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };

describe('HttpActivitySource (plan step 3)', () => {
  it('gets the subject with the service key on the internal path', async () => {
    handler = json(200, subject);
    expect(await source().get(A)).toEqual(subject);
    expect(seen).toEqual([{ url: `/internal/v1/activities/${A}/verification-subject`, key: KEY }]);
  });

  it('returns null for 404 and never calls out for a malformed id (no URL injection)', async () => {
    handler = json(404, { code: 'activity.notFound' });
    expect(await source().get(A)).toBeNull();
    seen.length = 0;
    expect(await source().get('../../etc/passwd')).toBeNull();
    expect(await source().read(A, '../x')).toBeNull();
    expect(seen).toEqual([]);
  });

  it('reads photo bytes with their content type, and null for 404', async () => {
    handler = (_q, res) => {
      res.writeHead(200, { 'content-type': 'image/png; charset=binary' });
      res.end(Buffer.from([1, 2, 3]));
    };
    expect(await source().read(A, P)).toEqual({ buffer: Buffer.from([1, 2, 3]), mimeType: 'image/png' });
    expect(seen[0]!.url).toBe(`/internal/v1/activities/${A}/photos/${P}`);
    handler = json(404, { code: 'photo.notFound' });
    expect(await source().read(A, P)).toBeNull();
  });

  it('treats a 404 without the service own not-found code as a technical failure, never as "nothing to do"', async () => {
    for (const body of [{}, { message: 'Cannot GET' }, { code: 'photo.notFound' }]) {
      handler = json(404, body);
      await expect(source().get(A)).rejects.toMatchObject({ code: 'internal.unavailable' });
    }
    handler = (_q, res) => {
      res.writeHead(404, { 'content-type': 'text/html' });
      res.end('<html>not found</html>');
    };
    await expect(source().get(A)).rejects.toMatchObject({ code: 'internal.unavailable' });
    handler = json(404, { code: 'activity.notFound' });
    await expect(source().read(A, P)).rejects.toMatchObject({ code: 'internal.unavailable' });
  });

  it('defaults the content type when the server sends none', async () => {
    handler = (_q, res) => {
      res.writeHead(200);
      res.end('x');
    };
    expect((await source().read(A, P))?.mimeType).toBe('application/octet-stream');
  });

  it.each([
    [401, 'internal.unauthorized'],
    [500, 'internal.unavailable'],
    [302, 'internal.unavailable'],
  ])('maps status %d to the stable code %s', async (status, code) => {
    handler = json(status, { message: 'secret detail' });
    await expect(source().get(A)).rejects.toMatchObject({ code });
    await expect(source().get(A)).rejects.not.toThrow(/secret/);
  });

  it('rejects an invalid or malformed body', async () => {
    handler = json(200, { id: 1 });
    await expect(source().get(A)).rejects.toMatchObject({ code: 'internal.invalidResponse' });
    handler = (_q, res) => res.end('not json');
    await expect(source().get(A)).rejects.toMatchObject({ code: 'internal.invalidResponse' });
  });

  it('bounds the response size', async () => {
    handler = (_q, res) => {
      res.writeHead(200, { 'content-type': 'image/jpeg' });
      res.end(Buffer.alloc(2048));
    };
    await expect(source({ maxPhotoBytes: 1024 }).read(A, P)).rejects.toMatchObject({ code: 'internal.tooLarge' });
  });

  it('times out and reports an unreachable server with stable codes', async () => {
    handler = () => undefined; // never answers
    await expect(source({ timeoutMs: 50 }).get(A)).rejects.toMatchObject({ code: 'internal.timeout' });
    await expect(source({ baseUrl: () => 'http://127.0.0.1:1' }).get(A)).rejects.toBeInstanceOf(InternalApiError);
    await expect(source({ baseUrl: () => 'not a url' }).get(A)).rejects.toMatchObject({ code: 'internal.unavailable' });
  });

  it('reports a baseUrl that is not ready yet (own server not listening) as a technical error', async () => {
    const s = source({
      baseUrl: () => {
        throw new Error('own server is not listening yet');
      },
    });
    await expect(s.get(A)).rejects.toMatchObject({ code: 'internal.unavailable' });
  });
});

describe('InMemoryActivitySource', () => {
  it('serves what was put in and null otherwise', async () => {
    const m = new InMemoryActivitySource();
    m.subjects.set(A, subject);
    m.photos.set(`${A}/${P}`, { buffer: Buffer.from([1]), mimeType: 'image/jpeg' });
    expect(await m.get(A)).toBe(subject);
    expect(await m.get('x')).toBeNull();
    expect(await m.read(A, P)).not.toBeNull();
    expect(await m.read(A, 'x')).toBeNull();
  });
});
