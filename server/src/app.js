import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config/index.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { generalLimiter } from './middleware/rateLimit.js';
import routes from './routes/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '../../dist');

const DEFAULT_VERCEL_PROJECT_PREFIXES = ['autoresumeai', 'auto-resume-ai', 'autoresume'];

export function isAllowedOrigin(origin, allowedOrigins = config.clientOrigins) {
  if (!origin || allowedOrigins.includes(origin)) return true;

  let url;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }

  if (url.protocol !== 'https:' || !url.hostname.endsWith('.vercel.app')) {
    return false;
  }

  const sub = url.hostname.slice(0, -'.vercel.app'.length).toLowerCase();
  if (!sub) return false;

  const prefixes = new Set(DEFAULT_VERCEL_PROJECT_PREFIXES);
  for (const entry of allowedOrigins) {
    try {
      const allowedUrl = new URL(entry);
      if (allowedUrl.hostname.endsWith('.vercel.app')) {
        const prefix = allowedUrl.hostname.slice(0, -'.vercel.app'.length).toLowerCase();
        if (prefix) prefixes.add(prefix);
      }
    } catch {
      // ignore non-URL entries
    }
  }

  for (const prefix of prefixes) {
    if (sub === prefix || sub.startsWith(`${prefix}-`)) return true;
  }
  return false;
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'img-src': ["'self'", 'data:', 'blob:'],
          'style-src': ["'self'", "'unsafe-inline'"],
          'font-src': ["'self'", 'data:'],
          'frame-src': ["'self'", 'blob:'],
          'connect-src': ["'self'", 'https://*.supabase.co', 'https://api.web3forms.com'],
          'upgrade-insecure-requests': null,
        },
      },
    }),
  );

  app.use(
    cors({
      origin(origin, cb) {
        if (isAllowedOrigin(origin, config.clientOrigins)) {
          return cb(null, true);
        }
        return cb(null, false);
      },
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      credentials: true,
    }),
  );

  app.use('/api', generalLimiter);
  app.use('/api', express.json({ limit: config.limits.jsonBodyLimit }));
  app.use('/api', routes);
  app.use('/api', notFound);

  // Serve the built frontend when available (production / `npm start`).
  if (fs.existsSync(path.join(distDir, 'index.html'))) {
    app.use(express.static(distDir, { index: false, maxAge: '1h' }));
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(distDir, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}
