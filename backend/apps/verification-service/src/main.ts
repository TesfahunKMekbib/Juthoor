import { runService } from '../../../libs/common/http/run-service.js';
import { createVerificationServiceApp } from './verification-service.bootstrap.js';

void runService('verification-service', async () => {
  const { app, config } = await createVerificationServiceApp(process.env);
  return { app, port: config.port };
});
