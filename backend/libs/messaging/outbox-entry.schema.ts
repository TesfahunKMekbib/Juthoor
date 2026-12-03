import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema } from 'mongoose';

/** One event stored with its owning document (plan section 2 "Outbox"): same document, same atomic update. */
@Schema({ _id: false })
export class OutboxEntryRecord {
  @Prop({ type: String, required: true }) eventId!: string;
  @Prop({ type: String, required: true }) type!: string;
  /** Envelope version, stored so a later contract version is republished as written. */
  @Prop({ type: Number, default: 1 }) version!: number;
  @Prop({ type: String, required: true }) producer!: string;
  /** Envelope `occurredAt` (ISO string), kept verbatim so the republished envelope is identical. */
  @Prop({ type: String, required: true }) occurredAt!: string;
  /** IDs, codes and numbers only (validated by the envelope on publish). */
  @Prop({ type: MongooseSchema.Types.Mixed, required: true }) payload!: unknown;
  @Prop({ type: Date, required: true }) createdAt!: Date;
  @Prop({ type: Date, default: null }) publishedAt!: Date | null;
  /** Failed publishes so far; at the relay's limit the entry is parked (`failedAt`) instead of retried forever. */
  @Prop({ type: Number, default: 0 }) attempts!: number;
  @Prop({ type: Date, default: null }) failedAt!: Date | null;
  /** Relay lease: another relay instance skips the entry until it passes (NFR-027). */
  @Prop({ type: Date, default: null }) lockedUntil!: Date | null;
}

export const OutboxEntryRecordSchema = SchemaFactory.createForClass(OutboxEntryRecord);

/** Partial index on unpublished entries only, so the relay poll stays cheap as published entries accumulate. */
export function addOutboxIndex(schema: MongooseSchema): void {
  schema.index({ 'outbox.publishedAt': 1 }, { partialFilterExpression: { 'outbox.publishedAt': { $type: 'null' } } });
}
