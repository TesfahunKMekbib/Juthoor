import { InMemoryEventBus } from '../../../libs/messaging/index.js';
import { createVerificationServiceApp } from './verification-service.bootstrap.js';

const base = {
  NODE_ENV: 'development',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/never_connected',
  INTERNAL_SERVICE_KEY: 'Qw7eRt5yUi3oPa1sDf9gHj2kLz4xCv6b',
  ACTIVITY_SERVICE_URL: 'http://127.0.0.1:3001',
  AI_PROVIDER: 'mock',
};
// The injected bus (test-only path) skips the broker rule so these cases isolate TLS; all fail before anything starts.
const start = (env: Record<string, string | undefined>) =>
  createVerificationServiceApp({ ...env }, { eventBus: new InMemoryEventBus(), logger: false });

describe('createVerificationServiceApp refuses unsafe startup (NFR-005)', () => {
  it('refuses a partial TLS set', async () => {
    await expect(start({ ...base, TLS_CERT_FILE: '/x' })).rejects.toThrow(/tls\.partialConfig/);
    await expect(start({ ...base, TLS_CA_FILE: '/x', TLS_KEY_FILE: '/y' })).rejects.toThrow(/tls\.partialConfig/);
  });

  it('refuses plaintext in production', async () => {
    await expect(start({ ...base, NODE_ENV: 'production', ACTIVITY_SERVICE_URL: 'https://a:3001' })).rejects.toThrow(
      /tls\.requiredInProduction/,
    );
  });

  it('refuses a missing or unknown NODE_ENV (M1)', async () => {
    for (const nodeEnv of [undefined, '', 'prod', 'Production', 'staging'])
      await expect(start({ ...base, NODE_ENV: nodeEnv })).rejects.toThrow(/NODE_ENV must be one of/);
  });

  it('refuses to run on its own with the in-memory bus', async () => {
    await expect(createVerificationServiceApp({ ...base }, { logger: false })).rejects.toThrow(
      /BROKER_PROVIDER must be "kafka"/,
    );
  });
});
