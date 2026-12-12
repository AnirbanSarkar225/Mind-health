import 'dotenv/config';
import express from 'express';
import cors from 'cors';

import { checkConnection, isPostgresMode, isNeonMode } from './config/db.js';
import { createTables } from './services/schema.js';
import authRoutes from './routes/auth.js';
import sessionRoutes from './routes/sessions.js';
import feedbackRoutes from './routes/feedback.js';
import classifyRoutes from './routes/classify.js';
import esp32Routes from './routes/esp32.js';
import llmRoutes from './routes/llmRoutes.js';
import { setupWebSocket } from './services/websocket.js';

const app = express();
const PORT = parseInt(process.env.PORT || '5000');
const IS_SERVERLESS = Boolean(process.env.VERCEL);
let databaseReady = false;
let initPromise = null;

app.use(cors({
  origin: true,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'ngrok-skip-browser-warning', 'x-requested-with', 'Accept'],
}));
app.use(express.json({ limit: '5mb' }));

async function initializeDatabase() {
  if (!isPostgresMode()) {
    await checkConnection();
    await createTables();
    databaseReady = true;
    console.log('  ✓ Local In-Memory Store Ready.\n');
    return;
  }

  const dbName = isNeonMode() ? 'Neon PostgreSQL' : 'PostgreSQL';
  const maxRetries = IS_SERVERLESS ? 2 : 5;
  const retryDelayMs = IS_SERVERLESS ? 1000 : 2000;

  console.log(`  [INFO] Checking ${dbName} connection...`);
  await checkConnection(maxRetries, retryDelayMs);

  console.log(`  [INFO] Synchronizing ${dbName} database tables...`);
  await createTables();
  databaseReady = true;
  console.log(`  ✓ ${dbName} Schema Synchronized.\n`);
}

function ensureDatabaseReady() {
  if (databaseReady) return Promise.resolve();
  if (!initPromise) {
    initPromise = initializeDatabase().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

app.use('/api/esp32', esp32Routes);
app.use('/api/llm', llmRoutes);

app.use('/api', async (req, res, next) => {
  if (req.path === '/health' || databaseReady) {
    return next();
  }

  if (IS_SERVERLESS) {
    try {
      await ensureDatabaseReady();
      return next();
    } catch (err) {
      console.error('[SERVERLESS DB INIT ERROR]', err.message);
      return res.status(503).json({
        error: 'Database connection is unavailable. Please try again in a moment.',
        code: 'DATABASE_NOT_READY',
      });
    }
  }

  return res.status(503).json({
    error: 'Database is still initializing. Please try again in a moment.',
    code: 'DATABASE_NOT_READY',
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/sessions', sessionRoutes);
app.use('/api/feedback', feedbackRoutes);
app.use('/api/classify', classifyRoutes);

app.get('/api/health', async (req, res) => {
  if (IS_SERVERLESS && !databaseReady) {
    try {
      await ensureDatabaseReady();
    } catch (err) {
      console.warn('[HEALTH DB CHECK]', err.message);
    }
  }

  const databaseLabel = isPostgresMode()
    ? (isNeonMode() ? 'Neon PostgreSQL Cloud' : 'PostgreSQL Cloud')
    : 'Local In-Memory Store';

  res.json({
    status: databaseReady ? 'ok' : 'starting',
    version: '4.0.0',
    engine: 'Node.js/Express',
    database: databaseLabel,
    databaseReady,
  });
});

async function initializeWithRetry() {
  try {
    await ensureDatabaseReady();
  } catch (e) {
    const dbName = isNeonMode() ? 'Neon PostgreSQL' : 'PostgreSQL';
    console.warn(`  [WARN] Initial ${dbName} connection notice:`, e.message);
    console.log('  [INFO] Retrying database initialization in 5s...\n');
    setTimeout(initializeWithRetry, 5000);
  }
}

async function start() {
  // 1. Immediately bind and listen on PORT so frontend proxy never receives 502 Bad Gateway
  const server = app.listen(PORT, () => {
    console.log(`\n  ✓ Gita-NeuroSync API running on http://localhost:${PORT}`);
    console.log(`  ✓ Health check: http://localhost:${PORT}/api/health`);
    if (isPostgresMode()) {
      const dbName = isNeonMode() ? 'Neon Cloud PostgreSQL' : 'Cloud PostgreSQL';
      console.log(`  ✓ Monitoring ${dbName} on startup & reconnect...\n`);
    } else {
      console.log(`  ✓ Mode: Local In-Memory Store (No external DB required)\n`);
    }
  });

  setupWebSocket(server);

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\n❌ [PORT ERROR] Port ${PORT} is already in use by another process.`);
    } else {
      console.error('Server error:', err);
    }
  });

  // 2. Perform connection check and table synchronization asynchronously
  await initializeWithRetry();
}

if (!IS_SERVERLESS) {
  start();
}

export default app;
