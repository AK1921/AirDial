import compression from 'compression';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { v4 as uuidv4 } from 'uuid';
import { isDatabaseConnected } from './config/db';
import { env, isCorsOriginAllowed } from './config/env';
import { apiRateLimiter } from './middleware/rateLimit';
import adminRoutes from './routes/admin';
import authRoutes from './routes/auth';
import callsRoutes from './routes/calls';
import contactsRoutes from './routes/contacts';
import invitesRoutes from './routes/invites';
import messagesRoutes from './routes/messages';
import usersRoutes from './routes/users';
import { getSystemConfig } from './services/configService';
import { getVapidPublicKey, initWebPush } from './services/notificationService';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  initWebPush();

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (isCorsOriginAllowed(origin)) {
          callback(null, true);
        } else {
          callback(new Error(`CORS blocked origin: ${origin}`));
        }
      },
      credentials: true,
    })
  );
  app.use(compression());
  app.use(express.json({ limit: '10mb' }));
  app.use((req, res, next) => {
    const requestId = String(req.headers['x-request-id'] || uuidv4());
    res.setHeader('X-Request-Id', requestId);
    const start = Date.now();
    res.on('finish', () => {
      if (env.nodeEnv !== 'test') {
        console.log(
          JSON.stringify({
            requestId,
            method: req.method,
            path: req.path,
            status: res.statusCode,
            durationMs: Date.now() - start,
          })
        );
      }
    });
    next();
  });
  app.use('/api', apiRateLimiter);

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'vmn-backend',
      deploymentMode: env.deploymentMode,
      paidInfrastructureEnabled: env.enablePaidInfrastructure,
      database: isDatabaseConnected() ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/notifications/vapid-public-key', (_req, res) => {
    res.json({ publicKey: getVapidPublicKey() });
  });

  app.get('/api/config/flags', async (_req, res) => {
    const config = await getSystemConfig();
    res.json({ featureFlags: config.featureFlags });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/users', usersRoutes);
  app.use('/api/contacts', contactsRoutes);
  app.use('/api/invites', invitesRoutes);
  app.use('/api/calls', callsRoutes);
  app.use('/api/messages', messagesRoutes);
  app.use('/api/admin', adminRoutes);

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[HTTP Error]', err.message);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

