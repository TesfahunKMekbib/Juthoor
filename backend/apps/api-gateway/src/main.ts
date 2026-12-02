import { createGatewayApp } from './gateway.bootstrap.js';

async function bootstrap(): Promise<void> {
  const { app, config } = await createGatewayApp(process.env);
  await app.listen(config.port);
}

void bootstrap();
