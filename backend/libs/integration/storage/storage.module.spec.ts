import type { Connection } from 'mongoose';
import { GridFsPhotoStorage } from './gridfs-photo-storage.js';
import { S3PhotoStorage } from './s3-photo-storage.js';
import { createPhotoStorage } from './storage.module.js';

describe('createPhotoStorage (NFR-023)', () => {
  const connection = {} as Connection;
  it('defaults to GridFS', () => {
    expect(createPhotoStorage({}, connection)).toBeInstanceOf(GridFsPhotoStorage);
  });
  it('selects S3', () => {
    const s = createPhotoStorage(
      {
        STORAGE_PROVIDER: 's3',
        STORAGE_ENDPOINT: 'http://localhost:9000',
        STORAGE_BUCKET: 'evidence',
        STORAGE_ACCESS_KEY_ID: 'a',
        STORAGE_SECRET_ACCESS_KEY: 'b',
      },
      connection,
    );
    expect(s).toBeInstanceOf(S3PhotoStorage);
    (s as S3PhotoStorage).onModuleDestroy();
  });
  it('fails closed on bad config', () => {
    expect(() => createPhotoStorage({ STORAGE_PROVIDER: 'nope' }, connection)).toThrow();
  });
});
