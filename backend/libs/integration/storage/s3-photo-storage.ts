import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Agent } from 'node:https';
import { Types } from 'mongoose';
import { clientAgentOptions } from '../../common/tls/index.js';
import type { PhotoStorage, PhotoToStore, StoredPhoto } from './photo-storage.js';
import type { S3StorageConfig } from './storage-config.js';

/** Object keys are generated here (NFR-008): fixed prefix + new ObjectId. Never from user input. */
const KEY_PREFIX = 'photos/';
const keyOf = (id: Types.ObjectId | string): string => `${KEY_PREFIX}${String(id)}`;

export function createS3Client(config: S3StorageConfig): S3Client {
  return new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    maxAttempts: config.maxAttempts,
    requestHandler: {
      connectionTimeout: config.connectTimeoutMs,
      requestTimeout: config.requestTimeoutMs,
      // TLS_CA_FILE replaces the system trust store for storage (only this CA is trusted).
      ...(config.ca ? { httpsAgent: new Agent(clientAgentOptions({ ca: config.ca })) } : {}),
    },
  });
}

/**
 * Stores sanitized photos in a private S3/MinIO bucket (ADR-0013, Q-F3). No public or presigned URLs:
 * photos are read back through the service and served by the API only.
 */
@Injectable()
export class S3PhotoStorage implements PhotoStorage, OnModuleDestroy {
  private readonly logger = new Logger(S3PhotoStorage.name);
  private readonly client: S3Client;

  constructor(
    private readonly config: S3StorageConfig,
    client?: S3Client,
  ) {
    this.client = client ?? createS3Client(config);
  }

  onModuleDestroy(): void {
    this.client.destroy();
  }

  async save(file: PhotoToStore, meta: { userId: string; kind: string }): Promise<StoredPhoto> {
    if (file.buffer.length > this.config.maxObjectBytes) throw new Error('Photo exceeds the storage size limit');
    const fileId = new Types.ObjectId();
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: keyOf(fileId),
        Body: file.buffer,
        ContentLength: file.buffer.length,
        ContentType: file.mimetype,
        // S3 user metadata is ASCII only; ids and kinds are.
        Metadata: { userid: meta.userId.replace(/[^\w.-]/g, '_'), kind: meta.kind.replace(/[^\w.-]/g, '_') },
      }),
    );
    return { fileId, fileName: file.originalname, mimeType: file.mimetype, sizeBytes: file.size };
  }

  async remove(fileIds: Types.ObjectId[]): Promise<void> {
    for (const id of fileIds) {
      try {
        // S3 delete is idempotent: a missing object is not an error.
        await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: keyOf(id) }));
      } catch (e) {
        // Code only, never the message. Orphans are left for a future sweep of photos/* keys.
        const code = (e as { name?: unknown } | null)?.name;
        this.logger.warn(`Could not delete stored photo ${String(id)} (${typeof code === 'string' ? code : 'error'})`);
      }
    }
  }

  async read(fileId: Types.ObjectId): Promise<{ buffer: Buffer; mimeType: string } | null> {
    let out;
    try {
      out = await this.client.send(new GetObjectCommand({ Bucket: this.config.bucket, Key: keyOf(fileId) }));
    } catch (e) {
      const err = e as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (err.name === 'NoSuchKey' || err.name === 'NotFound') return null;
      // A bare 404 counts as missing, but NoSuchBucket is a misconfiguration and must surface.
      if (err.$metadata?.httpStatusCode === 404 && err.name !== 'NoSuchBucket') return null;
      throw e;
    }
    const max = this.config.maxObjectBytes;
    if (!out.Body) throw new Error('Storage returned no body for an existing photo');
    if (typeof out.ContentLength === 'number' && out.ContentLength > max) {
      (out.Body as { destroy?: () => void }).destroy?.();
      throw new Error('Stored photo exceeds the size limit');
    }
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of out.Body as AsyncIterable<Uint8Array>) {
      total += chunk.length;
      if (total > max) {
        (out.Body as { destroy?: () => void }).destroy?.();
        throw new Error('Stored photo exceeds the size limit');
      }
      chunks.push(Buffer.from(chunk));
    }
    return { buffer: Buffer.concat(chunks), mimeType: out.ContentType ?? 'application/octet-stream' };
  }
}
