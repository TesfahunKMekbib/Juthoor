import { jest } from '@jest/globals';
import sharp from 'sharp';
import { BadRequestException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Types } from 'mongoose';
import { createLocationCipher } from '../../../../libs/common/config/app-config.js';
import { SharpEvidenceSanitizer } from '../../../../libs/integration/image/sharp-evidence-sanitizer.js';
import { InMemoryPhotoStorage } from '../../../../libs/integration/storage/in-memory-photo-storage.js';
import { ActivitiesService } from './activities.service.js';

// Loosely typed mock factory so tests can set any return value.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test mocks return arbitrary shapes
const mockFn = () => jest.fn<(...args: any[]) => any>();

const userId = new Types.ObjectId().toString();
const typeId = new Types.ObjectId();
const type = {
  _id: typeId,
  code: 'tree',
  category: 'planting',
  version: 1,
  status: 'published',
  name: { en: 'Tree', ar: 'Tree' },
  formFields: [],
  amount: { unit: 'trees', min: 1, max: 10 },
  description: { en: 'Plant a tree', ar: 'x' },
  photoRules: { minPhotos: 1, maxPhotos: 2, neededKinds: ['photo'], maxSizeMB: 1 },
};
const cipher = createLocationCipher('ab'.repeat(32));
let file: { originalname: string; mimetype: string; size: number; buffer: Buffer };
const jpeg = (withExif = false) => {
  const img = sharp({ create: { width: 16, height: 16, channels: 3, background: '#2a7' } }).jpeg();
  return (withExif ? img.withExif({ IFD0: { Copyright: 'secret-owner' } }) : img).toBuffer();
};
beforeAll(async () => {
  const buffer = await jpeg();
  file = { originalname: 'a.jpg', mimetype: 'image/jpeg', size: buffer.length, buffer };
});
const data = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    activityTypeId: String(typeId),
    description: 'Planted',
    doneAt: '2020-01-01T00:00:00Z',
    location: { source: 'manual', emirate: 'Dubai', area: '' },
    amount: { value: 2 },
    ...over,
  });

const chain = (result: unknown) => {
  const c: Record<string, jest.Mock> = {};
  c.lean = mockFn().mockResolvedValue(result);
  c.sort = mockFn().mockReturnValue(c);
  c.limit = mockFn().mockReturnValue(c);
  return c;
};
const storedActivity = (over: Record<string, unknown> = {}) => ({
  _id: new Types.ObjectId(),
  activityTypeId: typeId,
  status: 'submitted',
  description: 'Planted',
  doneAt: new Date(),
  locationEnc: cipher.encryptJson({ emirate: 'Dubai', area: 'Marina' }),
  answers: { x: 1 },
  amount: { value: 2, unit: 'trees' },
  photos: [],
  statusHistory: [],
  submittedAt: new Date(),
  ...over,
});

function setup() {
  const model = {
    findOne: mockFn(),
    find: mockFn(),
    create: mockFn(),
    findOneAndUpdate: mockFn(),
  };
  const types = { findById: mockFn().mockResolvedValue(type), findByIds: mockFn().mockResolvedValue([type]) };
  const photos = new InMemoryPhotoStorage();
  // Mocks stand in for the Mongoose model and the types service; cast through unknown.
  const svc = new ActivitiesService(
    model as unknown as ConstructorParameters<typeof ActivitiesService>[0],
    types as unknown as ConstructorParameters<typeof ActivitiesService>[1],
    photos,
    new SharpEvidenceSanitizer(),
    cipher,
  );
  return { model, types, photos, svc };
}

describe('ActivitiesService', () => {
  describe('submit', () => {
    it('returns the existing activity with created:false for a repeated submitKey (FR-015)', async () => {
      const { model, svc, photos } = setup();
      model.findOne.mockReturnValue(chain(storedActivity()));
      const r = await svc.submit(userId, data(), [file], 'key-1');
      expect(r.created).toBe(false);
      expect(model.create).not.toHaveBeenCalled();
      expect(photos.files.size).toBe(0);
    });

    it('creates once, stores photos and writes ActivitySubmitted to the outbox in the same insert (FR-015)', async () => {
      const { model, svc, photos } = setup();
      model.findOne.mockReturnValue(chain(null));
      const rec = storedActivity();
      model.create.mockResolvedValue({ toObject: () => rec });
      const r = await svc.submit(userId, data(), [file], '  key-2 ');
      expect(r.created).toBe(true);
      expect(photos.files.size).toBe(1);
      expect(model.create).toHaveBeenCalledTimes(1);
      const doc = model.create.mock.calls[0][0];
      expect(doc).toMatchObject({ submitKey: 'key-2', status: 'submitted' });
      expect(doc.outbox).toHaveLength(1);
      expect(doc.outbox[0]).toMatchObject({
        eventId: `ActivitySubmitted:${String(doc._id)}`,
        type: 'ActivitySubmitted',
        producer: 'activity-service',
        payload: { userId, activityTypeCode: 'tree', category: 'planting' },
        publishedAt: null,
      });
      // IDs and codes only: no description, emirate or coordinates in the event (NFR-004, NFR-007)
      expect(JSON.stringify(doc.outbox)).not.toMatch(/Planted|Dubai/);
    });

    it('generates a submit key when none is given', async () => {
      const { model, svc } = setup();
      model.findOne.mockReturnValue(chain(null));
      model.create.mockResolvedValue({ toObject: () => storedActivity() });
      await svc.submit(userId, data(), [file]);
      expect(model.create).toHaveBeenCalledWith(
        expect.objectContaining({ submitKey: expect.stringMatching(/^[0-9a-f-]{36}$/) }),
      );
    });

    it('rejects an invalid activity type id with 422 activityType.required', async () => {
      const { model, svc } = setup();
      model.findOne.mockReturnValue(chain(null));
      const p = svc.submit(userId, data({ activityTypeId: 'bad' }), [file], 'k');
      await expect(p).rejects.toBeInstanceOf(UnprocessableEntityException);
      await expect(p).rejects.toMatchObject({ errors: [{ field: 'activityTypeId', code: 'activityType.required' }] });
    });

    it('rejects an unpublished activity type with 422', async () => {
      const { model, types, svc } = setup();
      model.findOne.mockReturnValue(chain(null));
      types.findById.mockResolvedValue({ ...type, status: 'draft' });
      const p = svc.submit(userId, data(), [file], 'k');
      await expect(p).rejects.toBeInstanceOf(UnprocessableEntityException);
      await expect(p).rejects.toMatchObject({ errors: [{ code: 'activityType.unavailable' }] });
    });

    it('stores the manual emirate only in encrypted form, never stray coordinates (FR-012, NFR-004, NFR-007)', async () => {
      const { model, svc } = setup();
      model.findOne.mockReturnValue(chain(null));
      model.create.mockResolvedValue({ toObject: () => storedActivity() });
      const loc = { source: 'manual', emirate: 'Abu Dhabi', area: 'Reem', coordinates: { lat: 24.4539, lng: 54.3773 } };
      await svc.submit(userId, data({ location: loc }), [file], 'k');
      const doc = model.create.mock.calls[0][0];
      const json = JSON.stringify(doc);
      expect(json).not.toContain('24.45');
      expect(json).not.toContain('54.37');
      expect(json).not.toContain('coordinates');
      expect(doc.location).toBeUndefined();
      expect(cipher.decryptJson(doc.locationEnc)).toEqual({ emirate: 'Abu Dhabi', area: 'Reem' });
    });

    it('refuses a device location this phase and stores nothing (FR-020 deferred, Q-E3)', async () => {
      const { model, svc, photos } = setup();
      model.findOne.mockReturnValue(chain(null));
      const loc = { source: 'device', coordinates: { lat: 24.4539, lng: 54.3773 } };
      await expect(svc.submit(userId, data({ location: loc }), [file], 'k')).rejects.toMatchObject({
        errors: [{ field: 'location.source', code: 'location.sourceInvalid' }],
      });
      expect(model.create).not.toHaveBeenCalled();
      expect(photos.files.size).toBe(0);
    });

    it('rejects a spoofed MIME type: the bytes decide, not the header (FR-021)', async () => {
      const { model, svc, photos } = setup();
      model.findOne.mockReturnValue(chain(null));
      const fake = { originalname: 'x.jpg', mimetype: 'image/jpeg', size: 5, buffer: Buffer.from('<?php') };
      await expect(svc.submit(userId, data(), [fake], 'k')).rejects.toMatchObject({
        errors: [{ field: 'photos[0]', code: 'photos.typeNotAllowed' }],
      });
      expect(photos.files.size).toBe(0);
    });

    it('ignores a wrong client MIME type when the bytes are a real image (FR-021)', async () => {
      const { model, svc } = setup();
      model.findOne.mockReturnValue(chain(null));
      model.create.mockResolvedValue({ toObject: () => storedActivity() });
      const r = await svc.submit(userId, data(), [{ ...file, mimetype: 'application/octet-stream' }], 'k');
      expect(r.created).toBe(true);
    });

    it('reports an unreadable image as photos.unreadable (FR-021)', async () => {
      const { model, svc, photos } = setup();
      model.findOne.mockReturnValue(chain(null));
      const truncated = { ...file, buffer: file.buffer.subarray(0, 40), size: 40 };
      await expect(svc.submit(userId, data(), [truncated], 'k')).rejects.toMatchObject({
        errors: [{ field: 'photos[0]', code: 'photos.unreadable' }],
      });
      expect(photos.files.size).toBe(0);
    });

    it('rethrows unexpected sanitizer failures', async () => {
      const { model, svc } = setup();
      model.findOne.mockReturnValue(chain(null));
      jest.spyOn(SharpEvidenceSanitizer.prototype, 'sanitize').mockRejectedValueOnce(new Error('boom'));
      await expect(svc.submit(userId, data(), [file], 'k')).rejects.toThrow('boom');
    });

    it('stores a re-encoded copy without EXIF and with a generated name (NFR-007, NFR-008)', async () => {
      const { model, svc, photos } = setup();
      model.findOne.mockReturnValue(chain(null));
      model.create.mockResolvedValue({ toObject: () => storedActivity() });
      const withExif = await jpeg(true);
      expect((await sharp(withExif).metadata()).exif).toBeDefined();
      await svc.submit(
        userId,
        data(),
        [{ originalname: 'IMG_home_address.jpg', mimetype: 'image/jpeg', size: withExif.length, buffer: withExif }],
        'k',
      );
      const [saved] = [...photos.files.values()];
      expect((await sharp(saved.buffer).metadata()).exif).toBeUndefined();
      expect(saved.buffer.includes(Buffer.from('secret-owner'))).toBe(false);
      const doc = model.create.mock.calls[0][0];
      expect(doc.photos[0].fileName).toMatch(/^[0-9a-f-]{36}\.jpg$/);
      expect(JSON.stringify(doc)).not.toContain('IMG_home_address');
    });

    it('rejects a photo above the type size limit (FR-021)', async () => {
      const { model, svc, types } = setup();
      model.findOne.mockReturnValue(chain(null));
      types.findById.mockResolvedValue({ ...type, photoRules: { ...type.photoRules, maxSizeMB: 0.00001 } });
      await expect(svc.submit(userId, data(), [file], 'k')).rejects.toMatchObject({
        errors: [{ code: 'photos.tooLarge' }],
      });
    });

    it('rejects rule violations with 422 field errors and stores nothing (FR-023)', async () => {
      const { model, svc, photos } = setup();
      model.findOne.mockReturnValue(chain(null));
      await expect(svc.submit(userId, data({ description: '' }), [file], 'k')).rejects.toMatchObject({
        response: {
          statusCode: 422,
          code: 'validation.failed',
          errors: [{ field: 'description', code: 'description.required' }],
        },
      });
      expect(photos.files.size).toBe(0);
    });

    it('removes stored photos when saving fails, and rethrows', async () => {
      const { model, svc, photos } = setup();
      model.findOne.mockReturnValue(chain(null));
      model.create.mockRejectedValue(new Error('db down'));
      await expect(svc.submit(userId, data(), [file], 'k')).rejects.toThrow('db down');
      expect(photos.files.size).toBe(0);
    });

    it('returns the winner on a concurrent duplicate (E11000) (FR-015)', async () => {
      const { model, svc, photos } = setup();
      model.findOne.mockReturnValueOnce(chain(null)).mockReturnValueOnce(chain(storedActivity()));
      model.create.mockRejectedValue({ code: 11000 });
      const r = await svc.submit(userId, data(), [file], 'k');
      expect(r.created).toBe(false);
      expect(photos.files.size).toBe(0);
    });

    it('rethrows E11000 when no winner is found', async () => {
      const { model, svc } = setup();
      model.findOne.mockReturnValue(chain(null));
      model.create.mockRejectedValue({ code: 11000 });
      await expect(svc.submit(userId, data(), [file], 'k')).rejects.toEqual({ code: 11000 });
    });
  });

  describe('parseData', () => {
    it('rejects missing data', async () => {
      await expect(setup().svc.submit(userId, undefined, [])).rejects.toBeInstanceOf(BadRequestException);
    });
    it.each(['{not json', '[]', '"str"', 'null'])('rejects invalid data %s', async (raw) => {
      await expect(setup().svc.submit(userId, raw, [])).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('listForUser', () => {
    it('rejects an unknown status', async () => {
      await expect(setup().svc.listForUser(userId, 'bogus')).rejects.toBeInstanceOf(BadRequestException);
    });
    it('rejects a query-operator object as status and never queries with it (NoSQL injection)', async () => {
      const { model, svc } = setup();
      await expect(svc.listForUser(userId, { $ne: 'rejected' })).rejects.toBeInstanceOf(BadRequestException);
      await expect(svc.listForUser(userId, ['accepted'])).rejects.toBeInstanceOf(BadRequestException);
      expect(model.find).not.toHaveBeenCalled();
    });
    it('filters by a valid status and returns views', async () => {
      const { model, svc } = setup();
      model.find.mockReturnValue(chain([storedActivity({ status: 'accepted' })]));
      const list = await svc.listForUser(userId, 'accepted');
      expect(model.find).toHaveBeenCalledWith(expect.objectContaining({ status: 'accepted' }));
      expect(list).toHaveLength(1);
      expect(list[0].activityType.code).toBe('tree');
    });
    it('lists without a status filter', async () => {
      const { model, svc } = setup();
      model.find.mockReturnValue(chain([]));
      await svc.listForUser(userId);
      expect(model.find).toHaveBeenCalledWith(expect.not.objectContaining({ status: expect.anything() }));
    });
  });

  describe('getForUser', () => {
    it('404s for an invalid id', async () => {
      await expect(setup().svc.getForUser(userId, 'bad')).rejects.toBeInstanceOf(NotFoundException);
    });
    it('404s when not owned or not found (NFR-025)', async () => {
      const { model, svc } = setup();
      model.findOne.mockReturnValue(chain(null));
      await expect(svc.getForUser(userId, String(new Types.ObjectId()))).rejects.toBeInstanceOf(NotFoundException);
    });
    it('returns the decrypted location, owner photo url and reason codes only to the owner (NFR-009)', async () => {
      const { model, svc } = setup();
      const fileId = new Types.ObjectId();
      const rec = storedActivity({
        status: 'accepted',
        resultReasonCode: null,
        photos: [{ kind: 'photo', fileId, fileName: 'g.jpg', mimeType: 'image/jpeg', sizeBytes: 9 }],
      });
      model.findOne.mockReturnValue(chain(rec));
      const v = await svc.getForUser(userId, String(rec._id));
      expect(v.location).toEqual({ emirate: 'Dubai', area: 'Marina' });
      expect(v.photos[0].url).toBe(`/api/activities/${String(rec._id)}/photos/${String(fileId)}`);
      expect(v.acceptedAmount).toEqual({ value: 2, unit: 'trees' });
      expect(model.findOne.mock.calls[0][0]).toMatchObject({ userId: new Types.ObjectId(userId) });
    });
    it('returns a null location when decryption fails', async () => {
      const { model, svc } = setup();
      model.findOne.mockReturnValue(chain(storedActivity({ locationEnc: { v: 1, iv: 'a', tag: 'b', ct: 'c' } })));
      expect((await svc.getForUser(userId, String(new Types.ObjectId()))).location).toBeNull();
    });
    it('falls back to an Unknown type when the type is gone', async () => {
      const { model, types, svc } = setup();
      types.findById.mockRejectedValue(new NotFoundException());
      model.findOne.mockReturnValue(chain(storedActivity()));
      const v = await svc.getForUser(userId, String(new Types.ObjectId()));
      expect(v.activityType.name.en).toBe('Unknown');
      expect(v.answers[0].label).toEqual({ en: 'x', ar: 'x' });
    });
  });

  describe('getPhotoForUser (NFR-009, NFR-025)', () => {
    const fileId = new Types.ObjectId();
    it('returns the bytes to the owner', async () => {
      const { model, svc, photos } = setup();
      photos.files.set(String(fileId), {
        buffer: Buffer.from('img'),
        mimeType: 'image/jpeg',
        meta: { userId, kind: 'photo' },
      });
      model.findOne.mockReturnValue(chain(storedActivity()));
      const r = await svc.getPhotoForUser(userId, String(new Types.ObjectId()), String(fileId));
      expect(r.mimeType).toBe('image/jpeg');
      expect(model.findOne.mock.calls[0][0]).toMatchObject({
        userId: new Types.ObjectId(userId),
        'photos.fileId': fileId,
      });
    });
    it('404s for another owner, an unknown photo, bad ids, or a missing file', async () => {
      const { model, svc } = setup();
      model.findOne.mockReturnValue(chain(null));
      await expect(svc.getPhotoForUser(userId, String(new Types.ObjectId()), String(fileId))).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(svc.getPhotoForUser(userId, 'bad', String(fileId))).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.getPhotoForUser(userId, String(new Types.ObjectId()), 'bad')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      model.findOne.mockReturnValue(chain(storedActivity()));
      await expect(svc.getPhotoForUser(userId, String(new Types.ObjectId()), String(fileId))).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('decide / markPending / internal reads', () => {
    const decided = (over: Record<string, unknown> = {}) =>
      storedActivity({ status: 'accepted', userId: new Types.ObjectId(), ...over });
    const waiting = (over: Record<string, unknown> = {}) =>
      storedActivity({ status: 'submitted', userId: new Types.ObjectId(), ...over });
    const outboxOf = (model: ReturnType<typeof setup>['model']) =>
      model.findOneAndUpdate.mock.calls[0][1].$push.outbox.$each as {
        type: string;
        eventId: string;
        payload: Record<string, unknown>;
      }[];

    it('decides from the status it read, with the reason code in history and the events in the same update (FR-028)', async () => {
      const { model, svc } = setup();
      const id = new Types.ObjectId();
      model.findOne.mockReturnValueOnce(chain(waiting({ status: 'pending_technical_processing' })));
      model.findOneAndUpdate.mockReturnValueOnce(chain(decided()));
      expect(await svc.decide(id, 'accepted', null)).not.toBeNull();
      expect(model.findOne.mock.calls[0][0]).toEqual({
        _id: id,
        status: { $in: ['submitted', 'pending_technical_processing'] },
      });
      expect(model.findOneAndUpdate.mock.calls[0][0]).toEqual({ _id: id, status: 'pending_technical_processing' });
      const update = model.findOneAndUpdate.mock.calls[0][1];
      expect(update.$push.statusHistory).toMatchObject({
        from: 'pending_technical_processing',
        to: 'accepted',
        reasonCode: null,
      });
      const events = outboxOf(model);
      expect(events.map((e) => e.type)).toEqual(['ActivityDecided', 'ActivityAccepted']);
      expect(events[1]!.payload).toMatchObject({
        activityTypeCode: 'tree',
        category: 'planting',
        amount: { value: 2, unit: 'trees' },
      });
    });

    it('decide changes only status fields and the outbox, never the submitted details (FR-015, AC 5)', async () => {
      const { model, svc } = setup();
      model.findOne.mockReturnValueOnce(chain(waiting()));
      model.findOneAndUpdate.mockReturnValueOnce(chain(decided()));
      await svc.decide(new Types.ObjectId(), 'rejected', 'verification.evidenceUnrelated');
      const update = model.findOneAndUpdate.mock.calls[0][1];
      expect(Object.keys(update).sort()).toEqual(['$push', '$set']);
      expect(Object.keys(update.$set).sort()).toEqual(['resultReasonCode', 'status']);
      expect(Object.keys(update.$push).sort()).toEqual(['outbox', 'statusHistory']);
    });

    it('is a no-op for a duplicate or late delivery: already decided, or lost the race (FR-015, FR-028)', async () => {
      const { model, svc } = setup();
      model.findOne.mockReturnValueOnce(chain(null));
      expect(await svc.decide(new Types.ObjectId(), 'rejected', 'verification.evidenceUnrelated')).toBeNull();
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
      // another consumer won between read and write: the re-read finds it decided
      model.findOne.mockReturnValueOnce(chain(waiting())).mockReturnValueOnce(chain(null));
      model.findOneAndUpdate.mockReturnValueOnce(chain(null));
      expect(await svc.decide(new Types.ObjectId(), 'rejected', 'verification.evidenceUnrelated')).toBeNull();
    });

    it('re-reads and still decides when a concurrent markPending moved submitted -> pending (no lost decision)', async () => {
      const { model, svc } = setup();
      const id = new Types.ObjectId();
      model.findOne
        .mockReturnValueOnce(chain(waiting({ status: 'submitted' })))
        .mockReturnValueOnce(chain(waiting({ status: 'pending_technical_processing' })));
      model.findOneAndUpdate.mockReturnValueOnce(chain(null)).mockReturnValueOnce(chain(decided()));
      expect(await svc.decide(id, 'accepted', null)).not.toBeNull();
      expect(model.findOneAndUpdate.mock.calls[0][0]).toEqual({ _id: id, status: 'submitted' });
      expect(model.findOneAndUpdate.mock.calls[1][0]).toEqual({ _id: id, status: 'pending_technical_processing' });
      expect(model.findOneAndUpdate.mock.calls[1][1].$push.statusHistory).toMatchObject({
        from: 'pending_technical_processing',
        to: 'accepted',
      });
    });

    it('gives up with an error (so the delivery is retried) if the status keeps moving', async () => {
      const { model, svc } = setup();
      model.findOne.mockReturnValue(chain(waiting()));
      model.findOneAndUpdate.mockReturnValue(chain(null));
      await expect(svc.decide(new Types.ObjectId(), 'rejected', 'verification.lowRelevance')).rejects.toThrow(
        /could not settle/,
      );
      expect(model.findOneAndUpdate).toHaveBeenCalledTimes(3);
    });

    it('writes ActivityDecided but not ActivityAccepted for a non-accepted outcome (FR-046)', async () => {
      const { model, svc } = setup();
      model.findOne.mockReturnValueOnce(chain(waiting()));
      model.findOneAndUpdate.mockReturnValue(chain(decided({ status: 'rejected' })));
      await svc.decide(new Types.ObjectId(), 'rejected', 'verification.evidenceUnrelated');
      const events = outboxOf(model);
      expect(events.map((e) => e.type)).toEqual(['ActivityDecided']);
      expect(events[0]!.payload).toMatchObject({ status: 'rejected', reasonCode: 'verification.evidenceUnrelated' });
    });

    it('ActivityAccepted for category "other" carries amount null when there is no quantity (FR-043-045)', async () => {
      const { model, svc, types } = setup();
      types.findById.mockResolvedValue({ ...type, code: 'OTHER', category: 'other' });
      model.findOne.mockReturnValueOnce(chain(waiting({ amount: null })));
      model.findOneAndUpdate.mockReturnValue(chain(decided()));
      await svc.decide(new Types.ObjectId(), 'accepted', null);
      const accepted = outboxOf(model).find((e) => e.type === 'ActivityAccepted')!;
      expect(accepted.payload).toMatchObject({ category: 'other', amount: null });
    });

    it('writes nothing when the type is gone: no accepted activity without its ActivityAccepted (FR-046)', async () => {
      const { model, svc, types } = setup();
      types.findById.mockRejectedValue(new NotFoundException());
      model.findOne.mockReturnValueOnce(chain(waiting()));
      await expect(svc.decide(new Types.ObjectId(), 'accepted', null)).rejects.toBeInstanceOf(NotFoundException);
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('builds the events once even if the compare-and-set has to be retried', async () => {
      const { model, svc, types } = setup();
      model.findOne.mockReturnValue(chain(waiting()));
      model.findOneAndUpdate.mockReturnValueOnce(chain(null)).mockReturnValueOnce(chain(decided()));
      await svc.decide(new Types.ObjectId(), 'accepted', null);
      expect(types.findById).toHaveBeenCalledTimes(1);
      const first = model.findOneAndUpdate.mock.calls[0][1].$push.outbox.$each;
      expect(model.findOneAndUpdate.mock.calls[1][1].$push.outbox.$each).toEqual(first);
    });

    describe('backfillSubmittedEvents (upgrade path)', () => {
      it('gives a waiting activity without an outbox its ActivitySubmitted entry, once', async () => {
        const { model, svc } = setup();
        const old = waiting({ outbox: undefined });
        const find = chain([old]);
        model.find.mockReturnValue(find);
        const updateOne = mockFn().mockResolvedValue({ modifiedCount: 1 });
        (model as unknown as { updateOne: unknown }).updateOne = updateOne;
        expect(await svc.backfillSubmittedEvents()).toBe(1);
        expect(model.find.mock.calls[0][0].status).toEqual({ $in: ['submitted', 'pending_technical_processing'] });
        const [filter, update] = updateOne.mock.calls[0]!;
        expect(filter.$or).toEqual([{ outbox: { $exists: false } }, { outbox: { $size: 0 } }]); // conditional: idempotent
        expect(update.$push.outbox).toMatchObject({
          eventId: `ActivitySubmitted:${String(old._id)}`,
          type: 'ActivitySubmitted',
          payload: { activityTypeCode: 'tree', category: 'planting' },
          publishedAt: null,
        });
        expect(JSON.stringify(update)).not.toMatch(/Planted|Dubai/);
      });

      it('skips (and counts nothing for) an activity whose type is gone or that got an entry meanwhile', async () => {
        const { model, svc, types } = setup();
        const updateOne = mockFn().mockResolvedValue({ modifiedCount: 0 });
        (model as unknown as { updateOne: unknown }).updateOne = updateOne;
        model.find.mockReturnValue(chain([waiting(), waiting()]));
        types.findById.mockRejectedValueOnce(new Error('gone'));
        expect(await svc.backfillSubmittedEvents()).toBe(0);
        expect(updateOne).toHaveBeenCalledTimes(1); // the second lost the conditional update
      });
    });

    it('markPending moves submitted once, then only updates the reason code (FR-028)', async () => {
      const { model, svc } = setup();
      const id = new Types.ObjectId();
      model.findOneAndUpdate.mockReturnValueOnce(chain(decided({ status: 'pending_technical_processing' })));
      expect(await svc.markPending(id, 'processing.retrying')).not.toBeNull();
      expect(model.findOneAndUpdate).toHaveBeenCalledTimes(1);
      expect(model.findOneAndUpdate.mock.calls[0][0]).toEqual({ _id: id, status: 'submitted' });
      model.findOneAndUpdate.mockReset();
      model.findOneAndUpdate.mockReturnValueOnce(chain(null)).mockReturnValueOnce(chain(null));
      expect(await svc.markPending(id, 'processing.failedPermanently')).toBeNull();
      expect(model.findOneAndUpdate.mock.calls[1][0]).toEqual({
        _id: id,
        status: 'pending_technical_processing',
        resultReasonCode: { $nin: ['processing.failedPermanently', 'processing.failedPermanently'] },
      });
    });

    it('markPending never lets a late "retrying" overwrite "failedPermanently" (out-of-order delivery)', async () => {
      const { model, svc } = setup();
      const id = new Types.ObjectId();
      model.findOneAndUpdate.mockReturnValueOnce(chain(null)).mockReturnValueOnce(chain(null));
      await svc.markPending(id, 'processing.retrying');
      expect(model.findOneAndUpdate.mock.calls[1][0].resultReasonCode).toEqual({
        $nin: ['processing.retrying', 'processing.failedPermanently'],
      });
    });

    it('getVerificationSubject returns only the planned fields: emirate, no coordinates, area or user id', async () => {
      const { model, svc } = setup();
      expect(await svc.getVerificationSubject('nope')).toBeNull();
      model.findOne.mockReturnValueOnce(chain(null));
      expect(await svc.getVerificationSubject(String(new Types.ObjectId()))).toBeNull();
      const fileId = new Types.ObjectId();
      model.findOne.mockReturnValueOnce(
        chain(
          storedActivity({ userId: new Types.ObjectId(), photos: [{ fileId, kind: 'photo', mimeType: 'image/jpeg' }] }),
        ),
      );
      const r = await svc.getVerificationSubject(String(new Types.ObjectId()));
      expect(Object.keys(r!).sort()).toEqual(
        ['amount', 'answers', 'description', 'doneAt', 'emirate', 'id', 'photos', 'status', 'type'].sort(),
      );
      expect(r).toMatchObject({
        emirate: 'Dubai',
        status: 'submitted',
        amount: { value: 2, unit: 'trees' },
        photos: [{ id: String(fileId), kind: 'photo', mimeType: 'image/jpeg' }],
        type: { code: 'tree', category: 'planting', descriptionEn: 'Plant a tree', neededKinds: ['photo'] },
      });
      expect(typeof r!.doneAt).toBe('string');
      expect(JSON.stringify(r)).not.toMatch(/Marina|userId/);
      model.findOne.mockReturnValueOnce(
        chain(
          storedActivity({
            userId: new Types.ObjectId(),
            locationEnc: { v: 1, iv: 'x', tag: 'x', ct: 'x' },
            answers: undefined,
            amount: null,
          }),
        ),
      );
      const broken = await svc.getVerificationSubject(String(new Types.ObjectId()));
      expect(broken).toMatchObject({ emirate: '', answers: {}, amount: null });
    });

    it('getVerificationSubject lets a missing type surface as an error, not as "not found" (FR-028)', async () => {
      const { model, svc, types } = setup();
      types.findById.mockRejectedValue(new NotFoundException());
      model.findOne.mockReturnValueOnce(chain(storedActivity({ userId: new Types.ObjectId() })));
      await expect(svc.getVerificationSubject(String(new Types.ObjectId()))).rejects.toBeInstanceOf(NotFoundException);
    });

    it('getPhotoForVerification reads a photo of that activity only; anything else is 404', async () => {
      const { model, svc, photos } = setup();
      const stored = await photos.save(
        { originalname: 'p.jpg', mimetype: 'image/jpeg', size: 3, buffer: Buffer.from([1, 2, 3]) },
        { userId, kind: 'photo' },
      );
      const activityId = String(new Types.ObjectId());
      model.findOne.mockReturnValueOnce(chain(storedActivity()));
      const file = await svc.getPhotoForVerification(activityId, String(stored.fileId));
      expect(file.mimeType).toBe('image/jpeg');
      expect(model.findOne.mock.calls[0][0]).toMatchObject({ 'photos.fileId': stored.fileId });
      model.findOne.mockReturnValueOnce(chain(null));
      await expect(svc.getPhotoForVerification(activityId, String(stored.fileId))).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(svc.getPhotoForVerification('bad', String(stored.fileId))).rejects.toBeInstanceOf(NotFoundException);
      model.findOne.mockReturnValueOnce(chain(storedActivity()));
      await expect(svc.getPhotoForVerification(activityId, String(new Types.ObjectId()))).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});
