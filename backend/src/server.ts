import http from 'http';
import { connectDatabase } from './config/db';
import { env } from './config/env';
import { createApp } from './app';
import { initSignaling } from './socket/signaling';

async function bootstrap() {
  try {
    await connectDatabase();
    console.log(`[VMN] MongoDB connected (${env.mongodbUri})`);
  } catch (err) {
    console.error('[VMN] Failed to connect to MongoDB:', (err as Error).message);
    process.exit(1);
  }

  const app = createApp();
  const httpServer = http.createServer(app);
  initSignaling(httpServer);

  httpServer.listen(env.port, () => {
    console.log(
      `[VMN] Backend listening on http://localhost:${env.port} (mode=${env.deploymentMode}, paid=${env.enablePaidInfrastructure})`
    );
  });
}

bootstrap();

