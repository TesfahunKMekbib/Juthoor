import { runService } from '../../../libs/common/http/run-service.js';
import { createGatewayApp } from './gateway.bootstrap.js';

void runService('api-gateway', async () => {
  const { app, config } = await createGatewayApp(process.env);
  return { app, port: config.port };
});
