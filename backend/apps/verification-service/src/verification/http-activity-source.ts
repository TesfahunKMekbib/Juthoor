import { request as httpRequest, type Agent as HttpAgent, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import {
  parseVerificationSubject,
  SERVICE_KEY_HEADER,
  type VerificationSubjectDto,
} from '../../../../libs/contracts/index.js';
import type { PhotoSource, SubjectSource } from './activity-source.js';

/** A failed internal call. `code` is stable and carries no content (it is stored on the job). */
export class InternalApiError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'InternalApiError';
  }
}

export interface HttpActivitySourceOptions {
  /** Resolved per call so the transitional single process can use its own, late-bound, loopback address. */
  baseUrl: () => string;
  serviceKey: string;
  /** https.Agent with the dev CA (T13) when the URL is https. */
  agent?: HttpAgent;
  timeoutMs?: number;
  maxPhotoBytes?: number;
}

interface Reply {
  status: number;
  contentType: string;
  body: Buffer;
}

const ID = /^[a-f0-9]{24}$/i;

/**
 * HTTP adapter to activity-service `/internal/v1/**` (plan section 2 step 3). Sends the service key, never logs
 * it, and builds URLs only from validated 24-hex ids on a configured base (no SSRF via ids). Bodies are bounded.
 */
export class HttpActivitySource implements SubjectSource, PhotoSource {
  constructor(private readonly options: HttpActivitySourceOptions) {}

  async get(activityId: string): Promise<VerificationSubjectDto | null> {
    if (!ID.test(activityId)) return null;
    const reply = await this.call(`/internal/v1/activities/${activityId}/verification-subject`, 1_000_000);
    if (this.isNotFound(reply, 'activity.notFound')) return null;
    this.assertOk(reply);
    let json: unknown;
    try {
      json = JSON.parse(reply.body.toString('utf8'));
    } catch {
      throw new InternalApiError('internal.invalidResponse');
    }
    const subject = parseVerificationSubject(json);
    if (!subject) throw new InternalApiError('internal.invalidResponse');
    return subject;
  }

  async read(activityId: string, photoId: string): Promise<{ buffer: Buffer; mimeType: string } | null> {
    if (!ID.test(activityId) || !ID.test(photoId)) return null;
    const reply = await this.call(
      `/internal/v1/activities/${activityId}/photos/${photoId}`,
      this.options.maxPhotoBytes ?? 16 * 1024 * 1024,
    );
    if (this.isNotFound(reply, 'photo.notFound')) return null;
    this.assertOk(reply);
    return { buffer: reply.body, mimeType: reply.contentType };
  }

  /**
   * "Does not exist" only when activity-service says so by its own error code. Any other 404 (a wrong base URL, a
   * proxy, a route that is not there) is a technical failure that retries, never a silent "nothing to verify".
   */
  private isNotFound(reply: Reply, code: string): boolean {
    if (reply.status !== 404) return false;
    try {
      const body: unknown = JSON.parse(reply.body.toString('utf8'));
      return typeof body === 'object' && body !== null && (body as { code?: unknown }).code === code;
    } catch {
      return false;
    }
  }

  private assertOk(reply: Reply): void {
    if (reply.status === 401) throw new InternalApiError('internal.unauthorized');
    if (reply.status < 200 || reply.status > 299) throw new InternalApiError('internal.unavailable');
  }

  private call(path: string, maxBytes: number): Promise<Reply> {
    let url: URL;
    try {
      url = new URL(this.options.baseUrl() + path);
    } catch {
      return Promise.reject(new InternalApiError('internal.unavailable'));
    }
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    return new Promise<Reply>((resolve, reject) => {
      const fail = (code: string) => reject(new InternalApiError(code));
      const req = send(
        url,
        {
          method: 'GET',
          agent: this.options.agent,
          headers: { [SERVICE_KEY_HEADER]: this.options.serviceKey, accept: '*/*' },
          timeout: this.options.timeoutMs ?? 15_000,
        },
        (res: IncomingMessage) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (c: Buffer) => {
            size += c.length;
            if (size > maxBytes) {
              req.destroy();
              fail('internal.tooLarge');
              return;
            }
            chunks.push(c);
          });
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              contentType: String(res.headers['content-type'] ?? 'application/octet-stream')
                .split(';')[0]!
                .trim(),
              body: Buffer.concat(chunks),
            }),
          );
          res.on('error', () => fail('internal.unavailable'));
        },
      );
      req.on('timeout', () => {
        req.destroy();
        fail('internal.timeout');
      });
      req.on('error', () => fail('internal.unavailable'));
      req.end();
    });
  }
}
