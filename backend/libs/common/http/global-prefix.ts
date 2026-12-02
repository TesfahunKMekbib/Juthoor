import { RequestMethod, type INestApplication } from '@nestjs/common';

/**
 * `/api` prefix for the public API; `GET /health` is the service liveness probe the gateway aggregates (plan section 3).
 * `/internal/**` is excluded: it is the service-to-service API behind the
 * service key and must never sit under the participant prefix the gateway routes (plan sections 3 and 7).
 */
export function applyApiPrefix(app: Pick<INestApplication, 'setGlobalPrefix'>): void {
  app.setGlobalPrefix('api', {
    exclude: [
      { path: 'internal/{*path}', method: RequestMethod.ALL },
      { path: 'health', method: RequestMethod.GET },
    ],
  });
}
