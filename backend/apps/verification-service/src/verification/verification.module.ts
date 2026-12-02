import { Logger, Module } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import { Agent as HttpsAgent } from 'node:https';
import type { AddressInfo } from 'node:net';
import {
  resolveActivityServiceUrl,
  resolveInternalServiceKey,
} from '../../../../libs/common/internal/internal-config.js';
import { clientAgentOptions, loadTlsMaterial } from '../../../../libs/common/tls/index.js';
import { EventBus, OutboxRelay, OutboxRelayLifecycle, parseOutboxConfig } from '../../../../libs/messaging/index.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuditService } from '../audit/audit.service.js';
import { AI_CONFIG, AiModule } from '../../../../libs/integration/ai/ai.module.js';
import type { AiConfig } from '../../../../libs/integration/ai/ai-config.js';
import { IMAGE_PREPARER, type ImagePreparer } from '../../../../libs/integration/ai/image-prep.js';
import { MULTIMODAL_MODEL, type MultimodalModel } from '../../../../libs/integration/ai/multimodal-model.js';
import { ImageModule } from '../../../../libs/integration/image/image.module.js';
import { PHOTO_SOURCE, SUBJECT_SOURCE, type PhotoSource, type SubjectSource } from './activity-source.js';
import { VerificationAgent } from './agent/verification-agent.js';
import { HttpActivitySource } from './http-activity-source.js';
import { JOB_STORE, type JobStore } from './job-store.js';
import { JobOutboxStore } from './job-outbox.store.js';
import { MongoJobStore } from './mongo-job-store.js';
import { parseVerificationConfig, parseWorkerConfig } from './verification-config.js';
import { VerificationJob, VerificationJobSchema } from './verification-job.schema.js';
import { VerificationService } from './verification.service.js';
import { VerificationWorker } from './verification.worker.js';

/** True once the HTTP server of this process is bound to a port. */
function isListening(host: HttpAdapterHost): boolean {
  return host.httpAdapter?.getHttpServer()?.address() != null;
}

const VERIFICATION_AGENT = Symbol('VERIFICATION_AGENT');
const VERIFICATION_SERVICE_CONFIG = Symbol('VERIFICATION_SERVICE_CONFIG');

/** Verification domain (FR-024-028, FR-054): job queue, worker, agent wiring. Config is validated at boot. */
@Module({
  imports: [
    MongooseModule.forFeature([{ name: VerificationJob.name, schema: VerificationJobSchema }]),
    AuditModule,
    AiModule,
    ImageModule,
  ],
  providers: [
    { provide: JOB_STORE, useClass: MongoJobStore },
    {
      // One HTTP adapter serves both ports. Without ACTIVITY_SERVICE_URL (any environment) it calls this
      // process's own server on loopback, resolved per call because the port is only known after listen
      // (transitional single process, removed with T8). With an https URL it trusts the dev CA (T13, NFR-005).
      provide: SUBJECT_SOURCE,
      useFactory: (host: HttpAdapterHost) => {
        const configured = resolveActivityServiceUrl(process.env);
        if (!configured && process.env.NODE_ENV === 'production') {
          new Logger('VerificationModule').warn(
            'ACTIVITY_SERVICE_URL is not set: calling this process own server on loopback (single-process mode).',
          );
        }
        const tls = configured?.startsWith('https:') ? loadTlsMaterial(process.env) : null;
        return new HttpActivitySource({
          serviceKey: resolveInternalServiceKey(process.env),
          agent: tls ? new HttpsAgent({ ...clientAgentOptions(tls), keepAlive: true }) : undefined,
          baseUrl: () => {
            if (configured) return configured;
            const addr = host.httpAdapter.getHttpServer().address() as AddressInfo | string | null;
            if (!addr || typeof addr === 'string') throw new Error('own server is not listening yet');
            return `http://127.0.0.1:${addr.port}`;
          },
        });
      },
      inject: [HttpAdapterHost],
    },
    { provide: PHOTO_SOURCE, useExisting: SUBJECT_SOURCE },
    JobOutboxStore,
    {
      provide: OutboxRelayLifecycle,
      useFactory: (store: JobOutboxStore, bus: EventBus) => {
        const cfg = parseOutboxConfig(process.env);
        return new OutboxRelayLifecycle(
          new OutboxRelay(store, bus, {
            pollMs: cfg.pollMs,
            batchSize: cfg.batchSize,
            maxAttempts: cfg.maxAttempts,
            retentionMs: cfg.retentionMs,
          }),
        );
      },
      inject: [JobOutboxStore, EventBus],
    },
    {
      provide: VERIFICATION_SERVICE_CONFIG,
      useFactory: () => ({ ...parseVerificationConfig(process.env), worker: parseWorkerConfig(process.env) }),
    },
    {
      provide: VERIFICATION_AGENT,
      useFactory: (ai: AiConfig, model: MultimodalModel, preparer: ImagePreparer) =>
        new VerificationAgent(model, preparer, {
          maxCalls: ai.maxCalls,
          totalBudgetMs: ai.totalBudgetMs,
          minCallMs: ai.minCallMs,
          perCallTimeoutMs: ai.timeoutMs,
          followupBelow: ai.followupBelow,
          imageMaxPx: ai.imageMaxPx,
          maxImages: ai.maxImages,
          maxOutputTokens: ai.maxOutputTokens,
        }),
      inject: [AI_CONFIG, MULTIMODAL_MODEL, IMAGE_PREPARER],
    },
    {
      provide: VerificationService,
      useFactory: (
        cfg: ReturnType<typeof parseVerificationConfig> & { worker: ReturnType<typeof parseWorkerConfig> },
        subjects: SubjectSource,
        photos: PhotoSource,
        agent: VerificationAgent,
        audit: AuditService,
        store: JobStore,
        host: HttpAdapterHost,
      ) =>
        new VerificationService({
          subjects,
          photos,
          agent,
          audit,
          store,
          thresholds: cfg.thresholds,
          retry: cfg.retry,
          leaseMs: cfg.worker.leaseMs,
          batchSize: cfg.worker.batchSize,
          // Own-loopback mode can only call the internal API once this process listens (no attempt is wasted before).
          isReady: () => !!resolveActivityServiceUrl(process.env) || isListening(host),
        }),
      inject: [
        VERIFICATION_SERVICE_CONFIG,
        SUBJECT_SOURCE,
        PHOTO_SOURCE,
        VERIFICATION_AGENT,
        AuditService,
        JOB_STORE,
        HttpAdapterHost,
      ],
    },
    {
      provide: VerificationWorker,
      useFactory: (
        service: VerificationService,
        events: EventBus,
        cfg: ReturnType<typeof parseVerificationConfig> & { worker: ReturnType<typeof parseWorkerConfig> },
      ) => new VerificationWorker(service, events, { enabled: cfg.worker.enabled, pollMs: cfg.pollMs }),
      inject: [VerificationService, EventBus, VERIFICATION_SERVICE_CONFIG],
    },
  ],
  exports: [VerificationService],
})
export class VerificationModule {}
