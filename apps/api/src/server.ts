import express from 'express';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from './config.js';
import { pool, closeDatabase } from './db.js';
import { authRouter } from './routes/auth.js';
import { apiRouter } from './routes/api.js';

const app = express();
const PgSession = connectPgSimple(session);
const __dirname = dirname(fileURLToPath(import.meta.url));
const webDist = resolve(__dirname, '../../web/dist');

if (env.NODE_ENV === 'production') app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({ crossOriginEmbedderPolicy: false }));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '16kb' }));
app.use(session({
  name: 'nousduta.sid',
  store: new PgSession({ pool, tableName: 'user_sessions', createTableIfMissing: true, pruneSessionInterval: 60 * 15 }),
  secret: env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 1000 * 60 * 60 * 24 * 14,
    path: '/'
  }
}));

// All browser writes must carry the exact origin of the served dashboard.
// SameSite=Lax is an additional layer, not the only CSRF protection.
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const origin = req.get('origin');
    if (!origin || origin !== env.APP_ORIGIN) {
      res.status(403).json({ error: 'Cross-origin or origin-less state-changing request blocked.' });
      return;
    }
  }
  next();
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false
});
app.use('/api/auth/login', loginLimiter);

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false
});
const manualRunLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 2,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Manual agent run limit reached. Use the scheduled run or try again later.' }
});
const deletionLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 3,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Data deletion attempts are temporarily rate-limited.' }
});
app.use('/api', apiLimiter);
app.use('/api/agent/run-now', manualRunLimiter);
app.use('/api/privacy/delete', deletionLimiter);

// Liveness: process is running; independent of downstream dependencies.
app.get('/health', (_req, res) => {
  res.status(200).json({ ok: true, service: 'nousduta', timestamp: new Date().toISOString() });
});

// Readiness: traffic is accepted only after PostgreSQL and required migrations are ready.
app.get('/ready', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    const requiredMigrations = ['001_init.sql', '002_reliability_and_consent.sql', '003_operational_indexes.sql', '004_analysis_retry_queue.sql', '005_optional_auto_send.sql'];
    const migrations = await pool.query<{ name: string }>(
      'SELECT name FROM schema_migrations WHERE name = ANY($1::text[])',
      [requiredMigrations]
    );
    const appliedMigrations = new Set(migrations.rows.map((row) => row.name));
    if (requiredMigrations.some((name) => !appliedMigrations.has(name))) {
      res.status(503).json({ ok: false, database: 'connected', migrations: 'pending' });
      return;
    }
    res.status(200).json({ ok: true, service: 'nousduta', database: 'ready', timestamp: new Date().toISOString() });
  } catch {
    res.status(503).json({ ok: false, database: 'unavailable' });
  }
});

app.use(authRouter);
app.use('/api', apiRouter);
app.use('/assets', express.static(resolve(webDist, 'assets'), { maxAge: '1y', immutable: true }));
app.use(express.static(webDist, { index: false, maxAge: env.NODE_ENV === 'production' ? '1h' : 0 }));
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api') && !req.path.startsWith('/auth')) {
    res.sendFile(resolve(webDist, 'index.html'), (error) => error && next(error));
    return;
  }
  res.status(404).json({ error: 'Route not found.' });
});

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled API error:', error instanceof Error ? error.name : 'UnknownError');
  if (res.headersSent) return;
  res.status(500).json({ error: 'An internal error occurred. Check the service logs for details.' });
});

const server = app.listen(env.PORT, () => {
  console.log(`NousDūta API listening on ${env.APP_BASE_URL} (port ${env.PORT})`);
});

async function shutdown(signal: string) {
  console.log(`Received ${signal}; shutting down gracefully.`);
  server.close(async () => {
    await closeDatabase();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
