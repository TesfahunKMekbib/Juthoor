import { jest } from '@jest/globals';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { Logger } from '@nestjs/common';
import { Types } from 'mongoose';
import { Readable } from 'node:stream';
import { createS3Client, S3PhotoStorage } from './s3-photo-storage.js';
import type { S3StorageConfig } from './storage-config.js';

const config: S3StorageConfig = {
  provider: 's3',
  endpoint: 'https://minio:9000',
  region: 'us-east-1',
  bucket: 'evidence',
  accessKeyId: 'ak',
  secretAccessKey: 'sk',
  forcePathStyle: true,
  maxObjectBytes: 16,
  connectTimeoutMs: 3000,
  requestTimeoutMs: 20000,
  maxAttempts: 3,
};

function setup() {
  const send = jest.fn<(cmd: unknown) => Promise<unknown>>();
  const destroy = jest.fn();
  const storage = new S3PhotoStorage(config, { send, destroy } as unknown as S3Client);
  return { send, destroy, storage };
}

const file = (buffer: Buffer) => ({
  originalname: '../evil name.png',
  mimetype: 'image/png',
  size: buffer.length,
  buffer,
});

describe('S3PhotoStorage', () => {
  it('saves under a server-generated key, never the client file name (NFR-008)', async () => {
    const { send, storage } = setup();
    send.mockResolvedValue({});
    const stored = await storage.save(file(Buffer.from('abc')), { userId: 'u 1', kind: 'before' });
    const cmd = send.mock.calls[0][0] as PutObjectCommand;
    expect(cmd).toBeInstanceOf(PutObjectCommand);
    expect(cmd.input.Key).toBe(`photos/${String(stored.fileId)}`);
    expect(cmd.input.Key).not.toContain('evil');
    expect(cmd.input).toMatchObject({
      Bucket: 'evidence',
      ContentType: 'image/png',
      Metadata: { userid: 'u_1', kind: 'before' },
    });
    expect(cmd.input.ACL).toBeUndefined();
    expect(stored).toMatchObject({ fileName: '../evil name.png', mimeType: 'image/png', sizeBytes: 3 });
  });

  it('refuses oversized photos before calling S3', async () => {
    const { send, storage } = setup();
    await expect(storage.save(file(Buffer.alloc(17)), { userId: 'u', kind: 'k' })).rejects.toThrow('size limit');
    expect(send).not.toHaveBeenCalled();
  });

  it('propagates upload failures', async () => {
    const { send, storage } = setup();
    send.mockRejectedValue(new Error('down'));
    await expect(storage.save(file(Buffer.from('a')), { userId: 'u', kind: 'k' })).rejects.toThrow('down');
  });

  it('removes each object and tolerates failures', async () => {
    const { send, storage } = setup();
    const a = new Types.ObjectId();
    const b = new Types.ObjectId();
    send
      .mockRejectedValueOnce(Object.assign(new Error('secret detail'), { name: 'SlowDown' }))
      .mockResolvedValueOnce({});
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    await expect(storage.remove([a, b])).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledTimes(2);
    const cmd = send.mock.calls[1][0] as DeleteObjectCommand;
    expect(cmd).toBeInstanceOf(DeleteObjectCommand);
    expect(cmd.input.Key).toBe(`photos/${String(b)}`);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('(SlowDown)'));
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('secret detail'));
    warn.mockRestore();
  });

  it('streams a read back into a buffer', async () => {
    const { send, storage } = setup();
    send.mockResolvedValue({
      Body: Readable.from([Buffer.from('ab'), Buffer.from('cd')]),
      ContentType: 'image/png',
      ContentLength: 4,
    });
    const id = new Types.ObjectId();
    expect(await storage.read(id)).toEqual({ buffer: Buffer.from('abcd'), mimeType: 'image/png' });
    expect((send.mock.calls[0][0] as GetObjectCommand).input.Key).toBe(`photos/${String(id)}`);
  });

  it('defaults the mime type', async () => {
    const { send, storage } = setup();
    send.mockResolvedValue({ Body: Readable.from([Buffer.from('a')]) });
    expect((await storage.read(new Types.ObjectId()))?.mimeType).toBe('application/octet-stream');
  });

  it.each([[{ name: 'NoSuchKey' }], [{ name: 'NotFound' }], [{ name: 'Other', $metadata: { httpStatusCode: 404 } }]])(
    'returns null when missing (%j)',
    async (err) => {
      const { send, storage } = setup();
      send.mockRejectedValue(err);
      expect(await storage.read(new Types.ObjectId())).toBeNull();
    },
  );

  it('throws on NoSuchBucket, even with a 404, and on a missing body', async () => {
    const { send, storage } = setup();
    send.mockRejectedValueOnce({ name: 'NoSuchBucket', $metadata: { httpStatusCode: 404 } });
    await expect(storage.read(new Types.ObjectId())).rejects.toMatchObject({ name: 'NoSuchBucket' });
    send.mockResolvedValueOnce({});
    await expect(storage.read(new Types.ObjectId())).rejects.toThrow('no body');
  });

  it('rethrows other errors', async () => {
    const { send, storage } = setup();
    send.mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'AccessDenied' }));
    await expect(storage.read(new Types.ObjectId())).rejects.toThrow('denied');
  });

  it('bounds reads by declared length and by streamed bytes', async () => {
    const { send, storage } = setup();
    const declared = Readable.from([Buffer.from('a')]);
    send.mockResolvedValueOnce({ Body: declared, ContentLength: 17 });
    await expect(storage.read(new Types.ObjectId())).rejects.toThrow('size limit');
    expect(declared.destroyed).toBe(true);
    const streamed = Readable.from([Buffer.alloc(10), Buffer.alloc(10)]);
    send.mockResolvedValueOnce({ Body: streamed });
    await expect(storage.read(new Types.ObjectId())).rejects.toThrow('size limit');
    expect(streamed.destroyed).toBe(true);
  });

  it('destroys the client on shutdown', () => {
    const { destroy, storage } = setup();
    storage.onModuleDestroy();
    expect(destroy).toHaveBeenCalled();
  });
});

describe('createS3Client', () => {
  it('builds a client with and without a CA', async () => {
    const plain = createS3Client(config);
    expect(await plain.config.forcePathStyle).toBe(true);
    expect(await plain.config.maxAttempts()).toBe(3);
    const handler = plain.config.requestHandler as unknown as { configProvider: Promise<Record<string, unknown>> };
    const opts = await handler.configProvider;
    expect(opts['connectionTimeout']).toBe(3000);
    expect(opts['requestTimeout']).toBe(20000);
    expect((opts['httpsAgent'] as { options?: { ca?: unknown } }).options?.ca).toBeUndefined();
    const tls = createS3Client({ ...config, ca: Buffer.from('x') });
    const tlsOpts = await (tls.config.requestHandler as unknown as { configProvider: Promise<Record<string, unknown>> })
      .configProvider;
    expect((tlsOpts['httpsAgent'] as { options?: { ca?: unknown } }).options?.ca).toBeDefined();
    expect(tlsOpts['connectionTimeout']).toBe(3000);
    plain.destroy();
    tls.destroy();
  });
});
