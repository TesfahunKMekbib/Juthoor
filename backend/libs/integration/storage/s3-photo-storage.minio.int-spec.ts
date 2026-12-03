import { CreateBucketCommand, HeadBucketCommand } from '@aws-sdk/client-s3';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { Types } from 'mongoose';
import { createS3Client, S3PhotoStorage } from './s3-photo-storage.js';
import type { S3StorageConfig } from './storage-config.js';

/**
 * Integration test against a throwaway MinIO container (ADR-0013, T7). Run with `npm run test:int`.
 * Random host port bound to loopback, unique labelled container name, always removed.
 * Image: MINIO_TEST_IMAGE (default: chainguard/minio pinned by digest; minio/minio is no longer on Docker Hub).
 * Never pulls. With JUTHOOR_INT=1 (set by test:int) missing Docker or image FAILS; otherwise it skips.
 */
const IMAGE =
  process.env['MINIO_TEST_IMAGE'] ??
  'chainguard/minio@sha256:8cde9032435b9e5c99e2b19a72307e42ee733c8f7e00c918752a146564acae0e';
const STRICT = process.env['JUTHOOR_INT'] === '1';

function docker(...args: string[]): string {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 }).trim();
}

function dockerReady(): boolean {
  try {
    docker('info', '--format', '{{.ServerVersion}}');
    docker('image', 'inspect', IMAGE);
    return true;
  } catch {
    if (STRICT) throw new Error(`JUTHOOR_INT=1: Docker or image ${IMAGE} is unavailable (docker pull it first)`);
    return false;
  }
}

const available = dockerReady();
if (!available) console.warn('Docker or the MinIO image is unavailable: skipping the MinIO integration test');
const maybe = available ? describe : describe.skip;

maybe('S3PhotoStorage against MinIO', () => {
  const name = `juthoor-t7-minio-${randomBytes(6).toString('hex')}`;
  const accessKeyId = `ak${randomBytes(6).toString('hex')}`;
  const secretAccessKey = randomBytes(16).toString('hex');
  let config: S3StorageConfig;
  let storage: S3PhotoStorage;

  beforeAll(async () => {
    docker(
      'run',
      '-d',
      '--rm',
      '--name',
      name,
      '-p',
      '127.0.0.1::9000',
      '-e',
      `MINIO_ROOT_USER=${accessKeyId}`,
      '-e',
      `MINIO_ROOT_PASSWORD=${secretAccessKey}`,
      IMAGE,
      'server',
      '/tmp/data',
    );
    const port = docker('port', name, '9000/tcp').split('\n')[0]!.split(':').pop()!;
    config = {
      provider: 's3',
      endpoint: `http://127.0.0.1:${port}`,
      region: 'us-east-1',
      bucket: 'evidence',
      accessKeyId,
      secretAccessKey,
      forcePathStyle: true,
      maxObjectBytes: 1024,
      connectTimeoutMs: 3000,
      requestTimeoutMs: 20000,
      maxAttempts: 3,
    };
    let ready = false;
    for (let i = 0; i < 60 && !ready; i++) {
      try {
        ready = (await fetch(`${config.endpoint}/minio/health/ready`)).ok;
      } catch {
        // not up yet
      }
      if (!ready) await new Promise((r) => setTimeout(r, 500));
    }
    if (!ready) throw new Error('MinIO did not become ready in time');
    const admin = createS3Client(config);
    await admin.send(new CreateBucketCommand({ Bucket: config.bucket }));
    await admin.send(new HeadBucketCommand({ Bucket: config.bucket }));
    admin.destroy();
    storage = new S3PhotoStorage(config);
  }, 120_000);

  afterAll(() => {
    storage?.onModuleDestroy();
    try {
      docker('rm', '-f', name);
    } catch {
      // already gone (--rm)
    }
  }, 60_000);

  it('saves, reads, and removes a photo', async () => {
    const buffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const stored = await storage.save(
      { originalname: '../../x.png', mimetype: 'image/png', size: buffer.length, buffer },
      { userId: 'user-1', kind: 'after' },
    );
    expect(await storage.read(stored.fileId)).toEqual({ buffer, mimeType: 'image/png' });
    await storage.remove([stored.fileId]);
    expect(await storage.read(stored.fileId)).toBeNull();
  });

  it('treats missing objects as absent and deletes idempotently', async () => {
    const id = new Types.ObjectId();
    expect(await storage.read(id)).toBeNull();
    await expect(storage.remove([id])).resolves.toBeUndefined();
  });

  it('enforces the size bound', async () => {
    const buffer = Buffer.alloc(2048);
    await expect(
      storage.save(
        { originalname: 'a.png', mimetype: 'image/png', size: buffer.length, buffer },
        { userId: 'u', kind: 'k' },
      ),
    ).rejects.toThrow('size limit');
  });

  it('is private: anonymous access is denied', async () => {
    const buffer = Buffer.from('x');
    const stored = await storage.save(
      { originalname: 'a.png', mimetype: 'image/png', size: 1, buffer },
      { userId: 'u', kind: 'k' },
    );
    const res = await fetch(`${config.endpoint}/${config.bucket}/photos/${String(stored.fileId)}`);
    expect(res.status).toBe(403);
    await storage.remove([stored.fileId]);
  });
});
