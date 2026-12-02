import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import { isValidObjectId, Model, Types } from 'mongoose';
import type { FieldCipher } from '../../../../libs/common/crypto/field-cipher.js';
import {
  type ErrorDetail,
  ValidationFailedException,
} from '../../../../libs/common/errors/validation-failed.exception.js';
import {
  createEnvelope,
  WAITING_STATUSES,
  type EventEnvelope,
  type VerificationSubjectDto,
} from '../../../../libs/contracts/index.js';
import { toOutboxRecord } from '../../../../libs/messaging/mongo-outbox.js';
import {
  EVIDENCE_SANITIZER,
  EvidenceRejectedError,
  type EvidenceSanitizer,
  type SanitizedEvidence,
} from '../../../../libs/integration/image/evidence-sanitizer.js';
import { detectImageType } from '../../../../libs/integration/image/image-signature.js';
import {
  PHOTO_STORAGE,
  type PhotoStorage,
  type PhotoToStore,
  type StoredPhoto,
} from '../../../../libs/integration/storage/photo-storage.js';
import { ActivityTypesService, type ActivityTypeRecord } from './activity-types.service.js';
import { Activity, ACTIVITY_STATUSES, type ActivityLocation } from './activity.schema.js';
import { LOCATION_CIPHER } from './activity.tokens.js';
import { checkSubmission, type SubmissionInput } from './submission-rules.js';

const PRODUCER = 'activity-service' as const;

type ActivityRecord = Activity & {
  _id: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
};
type TypeRecord = ActivityTypeRecord;

export { WAITING_STATUSES };
export type DecidedStatus = 'accepted' | 'returned_for_correction' | 'rejected';

/** Set by verification-service when retries are used up; the activity must never go back to "retrying" (FR-028, Q-E4). */
const FAILED_PERMANENTLY = 'processing.failedPermanently';

/** Re-reads of the status when a compare-and-set loses to a concurrent move between the two waiting states. */
const DECIDE_MAX_READS = 3;
const MB = 1024 * 1024;
const MAX_PHOTO_DIMENSION = 2560;

@Injectable()
export class ActivitiesService {
  private readonly logger = new Logger(ActivitiesService.name);

  constructor(
    @InjectModel(Activity.name) private readonly activities: Model<Activity>,
    private readonly types: ActivityTypesService,
    @Inject(PHOTO_STORAGE) private readonly photos: PhotoStorage,
    @Inject(EVIDENCE_SANITIZER) private readonly sanitizer: EvidenceSanitizer,
    @Inject(LOCATION_CIPHER) private readonly cipher: FieldCipher,
  ) {}

  /**
   * Plan section 3 order: idempotency (FR-015), pure rules (FR-018-021, FR-023) incl. manual location (FR-012),
   * sanitize (FR-021, NFR-008), store, save, publish. Deterministic failures create no record (Q-E3).
   * A file's real type comes from its leading bytes; the client's MIME type is ignored (FR-021).
   */
  async submit(userId: string, rawData: string | undefined, files: PhotoToStore[], submitKeyHeader?: string) {
    const input = this.parseData(rawData);
    const submitKey = (submitKeyHeader ?? '').trim().slice(0, 100) || randomUUID();
    const userObjectId = new Types.ObjectId(userId);

    const existing = await this.activities.findOne({ userId: userObjectId, submitKey }).lean<ActivityRecord>();
    if (existing) return { created: false, activity: await this.toView(existing) };

    if (typeof input.activityTypeId !== 'string' || !isValidObjectId(input.activityTypeId)) {
      throw new ValidationFailedException([
        { field: 'activityTypeId', code: 'activityType.required', message: 'Please choose an activity type.' },
      ]);
    }
    const type = await this.types.findById(input.activityTypeId);
    if (type.status !== 'published') {
      throw new ValidationFailedException([
        { field: 'activityTypeId', code: 'activityType.unavailable', message: 'This activity type is not available.' },
      ]);
    }

    const { errors, clean } = checkSubmission(
      type,
      input,
      files.map((f) => ({ mimetype: detectImageType(f.buffer) ?? 'application/octet-stream', size: f.size })),
    );
    if (!clean) throw new ValidationFailedException(errors);

    // The manual emirate was validated by the rules (FR-012); GPS lookup (FR-020) is deferred to the next phase.
    const emirate = clean.location.emirate;

    // Re-encode every photo: EXIF/GPS dropped, file name generated (NFR-007, NFR-008).
    const clearPhotos = await this.sanitizeAll(files, type.photoRules.maxSizeMB * MB);
    const location: ActivityLocation = { emirate, area: clean.location.area };
    const locationEnc = this.cipher.encryptJson(location);

    // Store the photos, then the activity. If saving the activity fails, remove the photos again.
    const stored: StoredPhoto[] = [];
    let record: ActivityRecord;
    try {
      for (const [i, photo] of clearPhotos.entries()) {
        stored.push(
          await this.photos.save(
            { originalname: photo.fileName, mimetype: photo.mimeType, size: photo.sizeBytes, buffer: photo.buffer },
            { userId, kind: clean.photoKinds[i] },
          ),
        );
      }
      const now = new Date();
      const submittedId = new Types.ObjectId();
      // The event is written with the activity in one insert (outbox), so a crash cannot lose it (FR-015, FR-028).
      const submitted = createEnvelope(
        'ActivitySubmitted',
        String(submittedId),
        PRODUCER,
        { userId, activityTypeCode: type.code, category: type.category, submittedAt: now.toISOString() },
        { now },
      );
      const created = await this.activities.create({
        _id: submittedId,
        userId: userObjectId,
        activityTypeId: type._id,
        typeVersion: type.version,
        description: clean.description,
        doneAt: clean.doneAt,
        locationEnc,
        answers: clean.answers,
        amount: clean.amount,
        photos: stored.map((p, i) => ({ ...p, kind: clean.photoKinds[i], uploadedAt: now })),
        status: 'submitted',
        submitKey,
        statusHistory: [{ from: null, to: 'submitted', reasonCode: null, at: now }],
        submittedAt: now,
        outbox: [toOutboxRecord(submitted)],
      });
      record = created.toObject() as ActivityRecord;
    } catch (err) {
      await this.photos.remove(stored.map((p) => p.fileId));
      if ((err as { code?: number }).code === 11000) {
        // Two identical requests arrived at the same time: return the one that won.
        const winner = await this.activities.findOne({ userId: userObjectId, submitKey }).lean<ActivityRecord>();
        if (winner) return { created: false, activity: await this.toView(winner) };
      }
      throw err;
    }

    return { created: true, activity: await this.toView(record, type) };
  }

  private async sanitizeAll(files: PhotoToStore[], maxBytes: number): Promise<SanitizedEvidence[]> {
    const out: SanitizedEvidence[] = [];
    const errors: ErrorDetail[] = [];
    for (const [i, file] of files.entries()) {
      try {
        out.push(await this.sanitizer.sanitize(file.buffer, { maxBytes, maxDimension: MAX_PHOTO_DIMENSION }));
      } catch (err) {
        if (!(err instanceof EvidenceRejectedError)) throw err;
        errors.push({
          field: `photos[${i}]`,
          code: `photos.${err.code}`,
          message: 'This photo cannot be used. Please choose another one.',
        });
      }
    }
    if (errors.length) throw new ValidationFailedException(errors);
    return out;
  }

  /** The bytes of one photo of the caller's own activity; anything else is a 404 (NFR-009, NFR-025). */
  async getPhotoForUser(userId: string, activityId: string, photoId: string) {
    const notFound = () => new NotFoundException({ code: 'photo.notFound', message: 'Photo not found' });
    if (!isValidObjectId(activityId) || !isValidObjectId(photoId)) throw notFound();
    const fileId = new Types.ObjectId(photoId);
    const owned = await this.activities
      .findOne({
        _id: new Types.ObjectId(activityId),
        userId: new Types.ObjectId(userId),
        'photos.fileId': fileId,
      })
      .lean<ActivityRecord>();
    if (!owned) throw notFound();
    const file = await this.photos.read(fileId);
    if (!file) throw notFound();
    return file;
  }

  async listForUser(userId: string, status?: unknown) {
    const filter: Record<string, unknown> = { userId: new Types.ObjectId(userId) };
    if (status !== undefined && status !== '') {
      // Whitelist (backend.md, NoSQL operator injection): the filter gets our own constant, never the
      // client's value, so a query object such as ?status[$ne]=x can never reach Mongo.
      const known = ACTIVITY_STATUSES.find((s) => s === status);
      if (!known) throw new BadRequestException('Unknown status');
      filter.status = known;
    }
    const list = await this.activities.find(filter).sort({ submittedAt: -1 }).limit(100).lean<ActivityRecord[]>();
    const types = await this.types.findByIds([...new Set(list.map((a) => String(a.activityTypeId)))]);
    const byId = new Map(types.map((t) => [String(t._id), t]));
    return Promise.all(list.map((a) => this.toView(a, byId.get(String(a.activityTypeId)))));
  }

  async getForUser(userId: string, id: string) {
    const activity = isValidObjectId(id)
      ? await this.activities
          .findOne({ _id: new Types.ObjectId(id), userId: new Types.ObjectId(userId) })
          .lean<ActivityRecord>()
      : null;
    if (!activity) throw new NotFoundException({ code: 'activity.notFound', message: 'Activity not found' });
    return this.toView(activity);
  }

  /**
   * Moves an activity to a final status from submitted or pending_technical_processing. The update is
   * conditional on the status just read, so with several consumers or duplicate deliveries only the winning write
   * returns a record; a duplicate or late delivery finds the activity no longer waiting and returns null
   * (FR-015, FR-028). If a concurrent `markPending` changed the status between read and write, the status is read
   * again (bounded) instead of mistaking it for a duplicate. The events are pushed to the embedded outbox in the same
   * update (ActivityDecided; ActivityAccepted only for accepted, FR-032, FR-046). The type lookup for the accepted
   * event runs BEFORE the write and its failure propagates: nothing is committed, so a redelivery retries and an
   * accepted activity never exists without its credit event. Reason codes are stored on the status history.
   */
  async decide(activityId: Types.ObjectId, to: DecidedStatus, reasonCode: string | null) {
    const waiting = { _id: activityId, status: { $in: [...WAITING_STATUSES] } };
    let events: EventEnvelope[] | undefined;
    for (let attempt = 0; attempt < DECIDE_MAX_READS; attempt++) {
      const current = await this.activities.findOne(waiting).lean<ActivityRecord>();
      if (!current) return null; // already decided (duplicate or late delivery), or unknown
      const now = new Date();
      events ??= await this.decisionEvents(current, to, reasonCode, now);
      const from = current.status;
      const record = await this.activities
        .findOneAndUpdate(
          { _id: activityId, status: from },
          {
            $set: { status: to, resultReasonCode: reasonCode },
            $push: {
              statusHistory: { from, to, reasonCode, at: now },
              outbox: { $each: events.map((e) => toOutboxRecord(e)) },
            },
          },
          { returnDocument: 'after' },
        )
        .lean<ActivityRecord>();
      if (record) return record;
      // No match: either another consumer decided it (next read returns null) or the status moved between the two
      // waiting states (markPending); read again.
    }
    throw new Error('decide could not settle (concurrent updates)');
  }

  private async decisionEvents(
    current: ActivityRecord,
    to: DecidedStatus,
    reasonCode: string | null,
    now: Date,
  ): Promise<EventEnvelope[]> {
    const id = String(current._id);
    const userId = String(current.userId);
    const events: EventEnvelope[] = [
      createEnvelope(
        'ActivityDecided',
        id,
        PRODUCER,
        { userId, status: to, reasonCode, decidedAt: now.toISOString() },
        { now },
      ),
    ];
    if (to === 'accepted') {
      const type = await this.types.findById(String(current.activityTypeId));
      // Impact consumers must skip category "other": it has no calculation method (FR-043-045).
      events.push(
        createEnvelope(
          'ActivityAccepted',
          id,
          PRODUCER,
          {
            userId,
            activityTypeCode: type.code,
            category: type.category,
            amount: current.amount ? { value: current.amount.value, unit: current.amount.unit } : null,
            doneAt: current.doneAt.toISOString(),
          },
          { now },
        ),
      );
    }
    return events;
  }

  /**
   * Technical failure: the activity waits in pending_technical_processing (FR-028). From submitted it moves
   * and records history once; if already pending only the reason code changes (retrying -> failedPermanently).
   */
  async markPending(activityId: Types.ObjectId, reasonCode: string) {
    const now = new Date();
    const moved = await this.activities
      .findOneAndUpdate(
        { _id: activityId, status: 'submitted' },
        {
          $set: { status: 'pending_technical_processing', resultReasonCode: reasonCode },
          $push: {
            statusHistory: { from: 'submitted', to: 'pending_technical_processing', reasonCode, at: now },
          },
        },
        { returnDocument: 'after' },
      )
      .lean<ActivityRecord>();
    if (moved) return moved;
    return this.activities
      .findOneAndUpdate(
        {
          _id: activityId,
          status: 'pending_technical_processing',
          // Out-of-order safe: a late "retrying" never overwrites the terminal "failedPermanently".
          resultReasonCode: { $nin: [reasonCode, FAILED_PERMANENTLY] },
        },
        {
          $set: { resultReasonCode: reasonCode },
          $push: {
            statusHistory: {
              from: 'pending_technical_processing',
              to: 'pending_technical_processing',
              reasonCode,
              at: now,
            },
          },
        },
        { returnDocument: 'after' },
      )
      .lean<ActivityRecord>();
  }

  /**
   * What verification-service needs, served on the internal API only (never an HTTP view for participants). The
   * emirate comes from the encrypted location; coordinates and area are never returned (NFR-004, NFR-007).
   */
  async getVerificationSubject(activityId: string): Promise<VerificationSubjectDto | null> {
    if (!isValidObjectId(activityId)) return null;
    const a = await this.activities.findOne({ _id: new Types.ObjectId(activityId) }).lean<ActivityRecord>();
    if (!a) return null;
    // A missing type is a data fault, not "no such activity": let it surface as a technical failure (FR-028).
    const type = await this.types.findById(String(a.activityTypeId));
    return {
      id: String(a._id),
      status: a.status,
      description: a.description,
      doneAt: a.doneAt.toISOString(),
      answers: a.answers ?? {},
      amount: a.amount ? { value: a.amount.value, unit: a.amount.unit } : null,
      emirate: this.decryptLocation(a)?.emirate ?? '',
      photos: a.photos.map((p) => ({ id: String(p.fileId), kind: p.kind, mimeType: p.mimeType })),
      type: {
        code: type.code,
        category: type.category,
        descriptionEn: type.description.en,
        neededKinds: [...type.photoRules.neededKinds],
      },
    };
  }

  /**
   * Upgrade path (idempotent, safe to run at every boot): a waiting activity created before the outbox existed has no
   * outbox entry, so no ActivitySubmitted would ever reach verification (the old `findWaiting` sweep is gone). Give
   * each such activity its ActivitySubmitted entry. The update is conditional on the outbox still being empty. If a
   * verification job already exists, the republished event is a no-op there (unique job per activity), so the job
   * collection, owned by verification-service, is never read. Returns how many entries were added.
   */
  async backfillSubmittedEvents(limit = 500): Promise<number> {
    const noOutbox = { $or: [{ outbox: { $exists: false } }, { outbox: { $size: 0 } }] };
    const old = await this.activities
      .find({ status: { $in: [...WAITING_STATUSES] }, ...noOutbox })
      .limit(limit)
      .lean<ActivityRecord[]>();
    let added = 0;
    for (const a of old) {
      const type = await this.types.findById(String(a.activityTypeId)).catch(() => undefined);
      if (!type) {
        this.logger.error(`Backfill skipped: type missing (activityId=${String(a._id)})`);
        continue;
      }
      const event = createEnvelope(
        'ActivitySubmitted',
        String(a._id),
        PRODUCER,
        {
          userId: String(a.userId),
          activityTypeCode: type.code,
          category: type.category,
          submittedAt: a.submittedAt.toISOString(),
        },
        { now: a.submittedAt },
      );
      const res = await this.activities.updateOne(
        { _id: a._id, ...noOutbox },
        { $push: { outbox: toOutboxRecord(event) } },
        { timestamps: false },
      );
      added += res.modifiedCount;
    }
    return added;
  }

  /** One photo of an activity for verification-service; no owner check, the service key is the credential. */
  async getPhotoForVerification(activityId: string, photoId: string) {
    const notFound = () => new NotFoundException({ code: 'photo.notFound', message: 'Photo not found' });
    if (!isValidObjectId(activityId) || !isValidObjectId(photoId)) throw notFound();
    const fileId = new Types.ObjectId(photoId);
    const owned = await this.activities
      .findOne({ _id: new Types.ObjectId(activityId), 'photos.fileId': fileId })
      .lean<ActivityRecord>();
    if (!owned) throw notFound();
    const file = await this.photos.read(fileId);
    if (!file) throw notFound();
    return file;
  }

  private parseData(raw: string | undefined): SubmissionInput {
    if (!raw)
      throw new BadRequestException({
        code: 'request.malformed',
        message: 'Missing "data" field with the activity details (JSON).',
      });
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error();
      return parsed as SubmissionInput;
    } catch {
      throw new BadRequestException({ code: 'request.malformed', message: '"data" must be a JSON object.' });
    }
  }

  /** Owner-only: the location is decrypted here, so this must never serve anyone but the owner (NFR-004). */
  private decryptLocation(a: ActivityRecord): ActivityLocation | null {
    try {
      return this.cipher.decryptJson<ActivityLocation>(a.locationEnc);
    } catch {
      this.logger.error(`Location could not be decrypted (activityId=${String(a._id)})`);
      return null;
    }
  }

  /** The shape the app receives (plan section 1). */
  private async toView(a: ActivityRecord, type?: TypeRecord) {
    const t = type ?? (await this.types.findById(String(a.activityTypeId)).catch(() => undefined));
    const labels = new Map((t?.formFields ?? []).map((f) => [f.key, f.label]));
    const id = String(a._id);
    return {
      id,
      status: a.status,
      resultReasonCode: a.resultReasonCode ?? null,
      activityType: t
        ? { id: String(t._id), code: t.code, category: t.category, name: t.name }
        : { id: String(a.activityTypeId), code: '', category: '', name: { en: 'Unknown', ar: 'غير معروف' } },
      description: a.description,
      doneAt: a.doneAt,
      location: this.decryptLocation(a),
      answers: Object.entries(a.answers ?? {}).map(([key, value]) => ({
        key,
        label: labels.get(key) ?? { en: key, ar: key },
        value,
      })),
      amount: a.amount ? { value: a.amount.value, unit: a.amount.unit } : null,
      acceptedAmount: a.status === 'accepted' && a.amount ? { value: a.amount.value, unit: a.amount.unit } : null,
      photos: a.photos.map((p) => ({
        id: String(p.fileId),
        kind: p.kind,
        url: `/api/activities/${id}/photos/${String(p.fileId)}`,
        mimeType: p.mimeType,
        sizeBytes: p.sizeBytes,
      })),
      statusHistory: a.statusHistory.map(({ from, to, reasonCode, at }) => ({
        from,
        to,
        reasonCode: reasonCode ?? null,
        at,
      })),
      submittedAt: a.submittedAt,
      updatedAt: a.updatedAt,
    };
  }
}
