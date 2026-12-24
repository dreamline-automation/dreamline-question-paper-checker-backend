import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { pinoHttp } from 'pino-http';
import { requireLogin, requireOwnPassword, sameOriginOnly } from './middleware/security.js';
import { adminRoutes } from './routes/admin.js';
import { accountRoutes, publicAuthRoutes } from './routes/auth.js';
import { resultRoutes } from './routes/results.js';
import { studentRoutes } from './routes/students.js';
import { testRoutes } from './routes/tests.js';
import { AppError } from './services/errors.js';

const WEB = fileURLToPath(new URL('../web', import.meta.url));

export function createApp(env, logTo) {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY);
  app.use(helmet({
    // The website may use only its own files. Nothing from other addresses can run in it.
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], imgSrc: ["'self'"], fontSrc: ["'self'"], connectSrc: ["'self'"], manifestSrc: ["'self'"],
        formAction: ["'self'"], baseUri: ["'none'"], frameAncestors: ["'none'"],
      },
    },
    referrerPolicy: { policy: 'no-referrer' },
  }));
  if (env.NODE_ENV !== 'test') {
    app.use(
      pinoHttp({
        // Logs never contain cookies, passwords, form data or searched names.
        serializers: {
          req: (r) => ({ id: r.id, method: r.method, url: r.url.split('?')[0] }),
          res: (r) => ({ statusCode: r.statusCode }),
        },
      }, logTo),
    );
  }

  app.get('/healthz', (_req, res) => {
    const ok = mongoose.connection.readyState === 1;
    res.status(ok ? 200 : 503).json({ ok, address: env.APP_ORIGIN });
  });

  // No CORS headers are sent, so other websites cannot read anything from this API.
  const api = express.Router();
  api.use((req, res, next) => {
    if (!req.ip) return res.destroy(); // the visitor has already gone
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(
    rateLimit({
      windowMs: 60_000,
      limit: 600,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (_req, _res, next) => next(new AppError(429, 'TOO_MANY', 'Too many requests. Please wait a minute.')),
    }),
  );
  api.use(sameOriginOnly(env));
  api.use(express.json({ limit: '1mb' }));
  api.use(cookieParser());

  api.use('/auth', publicAuthRoutes(env));
  api.use(requireLogin(env)); // everything below this line needs login
  api.use('/auth', accountRoutes(env));
  api.use(requireOwnPassword);
  api.use('/admin', adminRoutes(env));
  api.use('/tests', testRoutes(env));
  api.use('/results', resultRoutes());
  api.use('/students', studentRoutes(env));
  api.use((_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Not found.')));

  app.use('/api', api);

  // The finished website (made by "npm run build" in the frontend) is in the "web" folder.
  const page = (_req, res) => res.set('Cache-Control', 'no-cache').sendFile('index.html', { root: WEB });
  app.get('/', page);
  app.use('/assets', express.static(join(WEB, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false })); // names change with every version
  app.use(express.static(WEB, { index: false, maxAge: '1h' }));
  // Any other address opens the website, which then shows the right screen.
  app.get('/{*path}', (req, res, next) => (req.accepts('html') && !/\.\w+$/.test(req.path) ? page(req, res) : next(new AppError(404, 'NOT_FOUND', 'Not found.'))));

  app.use((err, req, res, _next) => {
    if (err instanceof AppError) return res.status(err.status).json({ code: err.code, message: err.message });
    if (err.status >= 400 && err.status < 500) {
      return res.status(err.status).json({ code: 'BAD_REQUEST', message: 'The information sent was not correct.' });
    }
    if (req.log) req.log.error(err);
    else console.error(err);
    res.status(500).json({ code: 'SERVER', message: 'Something went wrong. Please try again.' });
  });
  return app;
}
