import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { parseOutboxConfig } from '../../../../libs/messaging/outbox-config.js';
import { MongoOutboxStore, type OutboxOwner } from '../../../../libs/messaging/mongo-outbox.js';
import { Activity } from './activity.schema.js';

/** Outbox over the embedded `outbox` array of the activity document (ADR-0013, plan section 2). */
@Injectable()
export class ActivityOutboxStore extends MongoOutboxStore {
  constructor(@InjectModel(Activity.name) activities: Model<Activity>) {
    super(activities as unknown as Model<OutboxOwner>, {
      ownerField: '_id',
      lockMs: parseOutboxConfig(process.env).lockMs,
    });
  }
}
