import { jest } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { IS_PUBLIC_KEY } from '../../../../libs/common/identity/participant.js';
import { ServiceKeyGuard } from '../../../../libs/common/internal/service-key.guard.js';
import { ActivitiesController } from './activities.controller.js';
import { InternalActivitiesController } from './internal-activities.controller.js';

const subject = { id: 'a' };
const make = (over: Record<string, unknown> = {}) => {
  const activities = {
    getVerificationSubject: jest.fn(() => Promise.resolve(subject)),
    getPhotoForVerification: jest.fn(() => Promise.resolve({ buffer: Buffer.from([1, 2]), mimeType: 'image/jpeg' })),
    ...over,
  };
  return { activities, controller: new InternalActivitiesController(activities as never) };
};

describe('InternalActivitiesController', () => {
  it('is mounted under internal/v1, guarded by the service key, and kept apart from participant routes (NFR-033)', () => {
    expect(Reflect.getMetadata(PATH_METADATA, InternalActivitiesController)).toBe('internal/v1/activities');
    expect(Reflect.getMetadata(GUARDS_METADATA, InternalActivitiesController)).toContain(ServiceKeyGuard);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, InternalActivitiesController)).toBe(true);
    // the participant controller is not public and not under /internal
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, ActivitiesController)).toBeUndefined();
    expect(Reflect.getMetadata(PATH_METADATA, ActivitiesController)).toBe('activities');
  });

  it('returns the subject, and 404 activity.notFound when there is none', async () => {
    expect(await make().controller.subject('x')).toBe(subject);
    const { controller } = make({ getVerificationSubject: jest.fn(() => Promise.resolve(null)) });
    await expect(controller.subject('x')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('streams the photo bytes with their content type', async () => {
    const file = await make().controller.photo('a', 'p');
    expect(file.getHeaders().type).toBe('image/jpeg');
  });
});
