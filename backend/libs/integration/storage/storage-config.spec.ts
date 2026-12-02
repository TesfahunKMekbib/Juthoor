import { jest } from '@jest/globals';
import { parseStorageConfig, StorageConfigError } from './storage-config.js';

const S3 = {
  STORAGE_PROVIDER: 's3',
  STORAGE_ENDPOINT: 'https://minio:9000',
  STORAGE_BUCKET: 'evidence',
  STORAGE_ACCESS_KEY_ID: 'ak',
  STORAGE_SECRET_ACCESS_KEY: 'sk',
};

describe('parseStorageConfig', () => {
  it('defaults to gridfs', () => {
    expect(parseStorageConfig({})).toEqual({ provider: 'gridfs' });
    expect(parseStorageConfig({ STORAGE_PROVIDER: 'gridfs' })).toEqual({ provider: 'gridfs' });
  });

  it('rejects an unknown provider', () => {
    expect(() => parseStorageConfig({ STORAGE_PROVIDER: 'ftp' })).toThrow(StorageConfigError);
  });

  it('parses a full s3 config with defaults', () => {
    expect(parseStorageConfig(S3)).toEqual({
      provider: 's3',
      endpoint: 'https://minio:9000',
      region: 'us-east-1',
      bucket: 'evidence',
      accessKeyId: 'ak',
      secretAccessKey: 'sk',
      forcePathStyle: false,
      maxObjectBytes: 20 * 1024 * 1024,
      connectTimeoutMs: 3000,
      requestTimeoutMs: 20000,
      maxAttempts: 3,
    });
  });

  it.each(['STORAGE_ENDPOINT', 'STORAGE_BUCKET', 'STORAGE_ACCESS_KEY_ID', 'STORAGE_SECRET_ACCESS_KEY'])(
    'requires %s',
    (name) => {
      expect(() => parseStorageConfig({ ...S3, [name]: ' ' })).toThrow(name);
    },
  );

  it('validates endpoint shape', () => {
    expect(() => parseStorageConfig({ ...S3, STORAGE_ENDPOINT: 'not a url' })).toThrow('absolute');
    expect(() => parseStorageConfig({ ...S3, STORAGE_ENDPOINT: 'ftp://x' })).toThrow('https or http');
    expect(() => parseStorageConfig({ ...S3, STORAGE_ENDPOINT: 'https://u:p@x:9000' })).toThrow('credentials');
  });

  it('refuses plain http in production but allows it elsewhere', () => {
    const http = { ...S3, STORAGE_ENDPOINT: 'http://localhost:9000' };
    expect(() => parseStorageConfig({ ...http, NODE_ENV: 'production' })).toThrow('https in production');
    expect(parseStorageConfig({ ...http, NODE_ENV: 'development' })).toMatchObject({ provider: 's3' });
    expect(parseStorageConfig({ ...S3, NODE_ENV: 'production' })).toMatchObject({ provider: 's3' });
  });

  it('refuses plain http when TLS_REQUIRED=true and rejects a bad flag', () => {
    const http = { ...S3, STORAGE_ENDPOINT: 'http://localhost:9000' };
    expect(() => parseStorageConfig({ ...http, TLS_REQUIRED: 'true' })).toThrow('TLS_REQUIRED=true');
    expect(parseStorageConfig({ ...http, TLS_REQUIRED: 'false' })).toMatchObject({ provider: 's3' });
    expect(parseStorageConfig({ ...S3, TLS_REQUIRED: 'true' })).toMatchObject({ provider: 's3' });
    expect(() => parseStorageConfig({ ...S3, TLS_REQUIRED: 'maybe' })).toThrow('TLS_REQUIRED must be');
  });

  it('bounds timeouts', () => {
    expect(
      parseStorageConfig({ ...S3, STORAGE_CONNECT_TIMEOUT_MS: '500', STORAGE_REQUEST_TIMEOUT_MS: '9000' }),
    ).toMatchObject({ connectTimeoutMs: 500, requestTimeoutMs: 9000 });
    for (const name of ['STORAGE_CONNECT_TIMEOUT_MS', 'STORAGE_REQUEST_TIMEOUT_MS'])
      for (const bad of ['0', '-5', 'x', '1.5', '99999999'])
        expect(() => parseStorageConfig({ ...S3, [name]: bad })).toThrow(name);
  });

  it('validates the bucket name', () => {
    expect(() => parseStorageConfig({ ...S3, STORAGE_BUCKET: 'Bad_Bucket' })).toThrow('bucket');
  });

  it('parses forcePathStyle and rejects junk', () => {
    expect(parseStorageConfig({ ...S3, STORAGE_FORCE_PATH_STYLE: 'true' })).toMatchObject({ forcePathStyle: true });
    expect(parseStorageConfig({ ...S3, STORAGE_FORCE_PATH_STYLE: 'false' })).toMatchObject({ forcePathStyle: false });
    expect(() => parseStorageConfig({ ...S3, STORAGE_FORCE_PATH_STYLE: 'yes' })).toThrow('true');
  });

  it('bounds the object size', () => {
    expect(parseStorageConfig({ ...S3, STORAGE_MAX_OBJECT_BYTES: '1024' })).toMatchObject({ maxObjectBytes: 1024 });
    for (const bad of ['0', '-1', '1.5', 'abc', '999999999999'])
      expect(() => parseStorageConfig({ ...S3, STORAGE_MAX_OBJECT_BYTES: bad })).toThrow('STORAGE_MAX_OBJECT_BYTES');
  });

  it('loads the CA for https only, and never leaks the path', () => {
    const read = jest.fn(() => Buffer.from('PEM'));
    expect(parseStorageConfig({ ...S3, TLS_CA_FILE: '/secret/ca.pem' }, read)).toMatchObject({
      ca: Buffer.from('PEM'),
    });
    read.mockClear();
    const plain = parseStorageConfig({ ...S3, STORAGE_ENDPOINT: 'http://h:9000', TLS_CA_FILE: '/x' }, read);
    expect(plain).not.toHaveProperty('ca');
    expect(read).not.toHaveBeenCalled();
    const fail = () => {
      throw new Error('ENOENT /secret/ca.pem');
    };
    expect(() => parseStorageConfig({ ...S3, TLS_CA_FILE: '/secret/ca.pem' }, fail)).toThrow(
      'TLS_CA_FILE points to a file that cannot be read',
    );
    try {
      parseStorageConfig({ ...S3, TLS_CA_FILE: '/secret/ca.pem' }, fail);
    } catch (e) {
      expect((e as Error).message).not.toContain('/secret');
    }
    expect(() => parseStorageConfig({ ...S3, TLS_CA_FILE: '/x' }, () => Buffer.alloc(0))).toThrow('empty');
  });
});
