// One-shot (compose service `minio-init`): creates the private evidence bucket if it does not exist (FR-021 storage,
// NFR-008/009: private by default, no public policy is ever set). Runs in the activity-service image because it already
// contains the S3 client. Trust anchor: NODE_EXTRA_CA_CERTS (the dev CA). Prints no credentials.
import { CreateBucketCommand, HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';

const need = (name) => {
  const v = (process.env[name] ?? '').trim();
  if (!v) throw new Error(`${name} is required`);
  return v;
};
const bucket = need('STORAGE_BUCKET');
const client = new S3Client({
  endpoint: need('STORAGE_ENDPOINT'),
  region: process.env.STORAGE_REGION || 'us-east-1',
  forcePathStyle: true,
  credentials: { accessKeyId: need('STORAGE_ACCESS_KEY_ID'), secretAccessKey: need('STORAGE_SECRET_ACCESS_KEY') },
  maxAttempts: 10,
});
try {
  await client.send(new HeadBucketCommand({ Bucket: bucket }));
  process.stdout.write(`bucket ${bucket} exists\n`);
} catch {
  await client.send(new CreateBucketCommand({ Bucket: bucket }));
  process.stdout.write(`bucket ${bucket} created (private)\n`);
} finally {
  client.destroy();
}
