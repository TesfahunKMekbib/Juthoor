import type { VerificationSubjectDto } from '../../../../libs/contracts/index.js';

/**
 * Ports to read what verification needs from activity-service (NFR-023, ADR-0013). The only coupling between
 * the two services besides events: verification-service never imports activity-service code or reads its data.
 */
export interface SubjectSource {
  /** The activity as verification sees it, or null when it does not exist. Throws on a technical failure. */
  get(activityId: string): Promise<VerificationSubjectDto | null>;
}

export interface PhotoSource {
  /** Photo bytes, or null when the activity or photo does not exist. Throws on a technical failure. */
  read(activityId: string, photoId: string): Promise<{ buffer: Buffer; mimeType: string } | null>;
}

export const SUBJECT_SOURCE = Symbol('SUBJECT_SOURCE');
export const PHOTO_SOURCE = Symbol('PHOTO_SOURCE');

/** Test and local adapter holding subjects and photos in memory. */
export class InMemoryActivitySource implements SubjectSource, PhotoSource {
  readonly subjects = new Map<string, VerificationSubjectDto>();
  readonly photos = new Map<string, { buffer: Buffer; mimeType: string }>();

  get(activityId: string): Promise<VerificationSubjectDto | null> {
    return Promise.resolve(this.subjects.get(activityId) ?? null);
  }

  read(activityId: string, photoId: string): Promise<{ buffer: Buffer; mimeType: string } | null> {
    return Promise.resolve(this.photos.get(`${activityId}/${photoId}`) ?? null);
  }
}
