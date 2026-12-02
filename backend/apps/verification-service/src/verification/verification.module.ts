import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SERVICE_ENV, type ServiceEnv } from '../../../../libs/common/config/service-env.module.js';
import { Agent as HttpsAgent } from 'node:https';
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
      // One HTTP adapter serves both ports. It calls the separate activity-service at ACTIVITY_SERVICE_URL (required,
      // https in production). With an https URL it trusts the CA of TLS_CA_FILE (T13, NFR-005).
      provide: SUBJECT_SOURCE,
      useFactory: (env: ServiceEnv) => {
        const baseUrl = resolveActivityServiceUrl(env);
        const tls = baseUrl.startsWith('https:') ? loadTlsMaterial(env) : null;
        return new HttpActivitySource({
          serviceKey: resolveInternalServiceKey(env),
          agent: tls ? new HttpsAgent({ ...clientAgentOptions(tls), keepAlive: true }) : undefined,
          baseUrl: () => baseUrl,
        });
      },
      inject: [SERVICE_ENV],
    },
    { provide: PHOTO_SOURCE, useExisting: SUBJECT_SOURCE },
    JobOutboxStore,
    {
      provide: OutboxRelayLifecycle,
      useFactory: (store: JobOutboxStore, bus: EventBus, env: ServiceEnv) => {
        const cfg = parseOutboxConfig(env);
        return new OutboxRelayLifecycle(
          new OutboxRelay(store, bus, {
            pollMs: cfg.pollMs,
            batchSize: cfg.batchSize,
            maxAttempts: cfg.maxAttempts,
            retentionMs: cfg.retentionMs,
          }),
        );
      },
      inject: [JobOutboxStore, EventBus, SERVICE_ENV],
    },
    {
      provide: VERIFICATION_SERVICE_CONFIG,
      useFactory: (env: ServiceEnv) => ({ ...parseVerificationConfig(env), worker: parseWorkerConfig(env) }),
      inject: [SERVICE_ENV],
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
        }),
      inject: [VERIFICATION_SERVICE_CONFIG, SUBJECT_SOURCE, PHOTO_SOURCE, VERIFICATION_AGENT, AuditService, JOB_STORE],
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
