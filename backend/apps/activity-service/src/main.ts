import { runService } from '../../../libs/common/http/run-service.js';
import { createActivityServiceApp } from './activity-service.bootstrap.js';

void runService('activity-service', async () => {
  const { app, config } = await createActivityServiceApp(process.env);
  return { app, port: config.app.port };
});
