// Prints a throw-away env file (file mode 0600 when redirected into a file) for compose.test.yml (plan arch-microservices section 5, T9/T10): fresh random secrets on
// every run, so nothing secret is ever committed. Usage: node scripts/compose-test-env.mjs > "$RUNNER_TEMP/compose.test.env"
import { randomBytes } from 'node:crypto';
import { fchmodSync } from 'node:fs';

const hex = (bytes) => randomBytes(bytes).toString('hex');
const lines = {
  GATEWAY_SIGNING_KEY: hex(32),
  INTERNAL_SERVICE_KEY: hex(32),
  LOCATION_ENCRYPTION_KEY: hex(32),
  MONGO_ACTIVITY_ROOT_PASSWORD: hex(24),
  MONGO_ACTIVITY_PASSWORD: hex(24),
  MONGO_VERIFICATION_ROOT_PASSWORD: hex(24),
  MONGO_VERIFICATION_PASSWORD: hex(24),
  MINIO_ROOT_USER: `root${hex(6)}`,
  MINIO_ROOT_PASSWORD: hex(24),
  STORAGE_ACCESS_KEY_ID: `juthoor${hex(6)}`,
  STORAGE_SECRET_ACCESS_KEY: hex(24),
  KAFKA_ADMIN_PASSWORD: hex(24),
  KAFKA_ACTIVITY_PASSWORD: hex(24),
  KAFKA_VERIFICATION_PASSWORD: hex(24),
};
// Mode 0600 even when the runner redirects stdout into a new file (fd 1 is that file); no-op for a pipe or terminal.
try {
  fchmodSync(1, 0o600);
} catch {
  /* stdout is not a regular file */
}
process.stdout.write(Object.entries(lines).map(([k, v]) => `${k}=${v}\n`).join(''));
