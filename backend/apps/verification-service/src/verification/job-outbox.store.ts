import { Inject, Injectable } from '@nestjs/common';
import { SERVICE_ENV, type ServiceEnv } from '../../../../libs/common/config/service-env.module.js';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { parseOutboxConfig } from '../../../../libs/messaging/outbox-config.js';
import { MongoOutboxStore, type OutboxOwner } from '../../../../libs/messaging/mongo-outbox.js';
import { VerificationJob } from './verification-job.schema.js';

/** Outbox over the embedded `outbox` array of the verification job (ADR-0013, plan section 2). */
@Injectable()
export class JobOutboxStore extends MongoOutboxStore {
  constructor(@InjectModel(VerificationJob.name) jobs: Model<VerificationJob>, @Inject(SERVICE_ENV) env: ServiceEnv) {
    super(jobs as unknown as Model<OutboxOwner>, {
      ownerField: 'activityId',
      lockMs: parseOutboxConfig(env).lockMs,
    });
  }
}
