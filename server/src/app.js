import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import healthRouter from './routes/health.js';
import authRouter from './routes/auth.js';
import matchesRouter from './routes/matches.js';
import pushRouter from './routes/push.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();

  app.use(
    helmet({
      contentSecurityPolicy: false, // Allows Vite fonts, inline PWA styles, WS upgrades
      crossOriginEmbedderPolicy: false,
    })
  );
  app.use(
    cors({
      origin: config.clientOrigin === '*' ? true : config.clientOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '256kb' }));

  // API Routes
  app.use('/api/health', healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/matches', matchesRouter);
  app.use('/api/push', pushRouter);

  // Unknown API route -> JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Serve built React SPA in production (single-service deploy on Render/Docker!)
  const clientDist = path.resolve(__dirname, '../../client/dist');
  if (config.serveClientDist && fs.existsSync(clientDist)) {
    app.use(express.static(clientDist, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('sw.js')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          res.setHeader('Service-Worker-Allowed', '/');
        }
      },
    }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // Centralized error handler
  app.use((err, _req, res, _next) => {
    const status = err.status || 500;
    if (status >= 500) {
      console.error('[server error]', err);
    }
    res.status(status).json({
      error: status >= 500 ? 'Internal server error.' : err.message,
      ...(err.code ? { code: err.code } : {}),
    });
  });

  return app;
}
