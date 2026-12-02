import { Module } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { SERVICE_ENV, type ServiceEnv } from '../../common/config/service-env.module.js';
import type { Connection } from 'mongoose';
import { GridFsPhotoStorage } from './gridfs-photo-storage.js';
import { PHOTO_STORAGE, type PhotoStorage } from './photo-storage.js';
import { S3PhotoStorage } from './s3-photo-storage.js';
import { parseStorageConfig } from './storage-config.js';

/** Provider chosen by STORAGE_PROVIDER (gridfs default | s3), validated at boot (NFR-023). */
export function createPhotoStorage(env: NodeJS.ProcessEnv, connection: Connection): PhotoStorage {
  const config = parseStorageConfig(env);
  return config.provider === 's3' ? new S3PhotoStorage(config) : new GridFsPhotoStorage(connection);
}

@Module({
  providers: [
    {
      provide: PHOTO_STORAGE,
      useFactory: (env: ServiceEnv, connection: Connection) => createPhotoStorage(env, connection),
      inject: [SERVICE_ENV, getConnectionToken()],
    },
  ],
  exports: [PHOTO_STORAGE],
})
export class StorageModule {}
