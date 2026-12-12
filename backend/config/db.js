import pg from 'pg';
import dns from 'dns';
import memoryDb from './memoryDb.js';

// Ensure IPv4 first on Windows to avoid IPv6 connection timeouts
if (typeof dns.setDefaultResultOrder === 'function') {
  dns.setDefaultResultOrder('ipv4first');
}

const databaseUrl = (process.env.DATABASE_URL || process.env.POSTGRES_URL || '').trim();
const isPostgres = databaseUrl.length > 0;
const isNeonHost = /neon\.tech/i.test(databaseUrl);

let pool = null;
let isConnected = false;
let reconnectTimer = null;

function buildPoolConfig(rawUrl) {
  const isLocalHost = rawUrl.includes('localhost') || rawUrl.includes('127.0.0.1');
  const hasSslMode = /[?&]sslmode=/i.test(rawUrl);

  let connectionString = rawUrl;
  let ssl;

  if (process.env.PGSSL === 'false') {
    ssl = false;
  } else if (process.env.PGSSL_REJECT_UNAUTHORIZED === 'false') {
    // Safely strip sslmode without corrupting other query params like ?channel_binding=require
    try {
      const parsed = new URL(rawUrl);
      parsed.searchParams.delete('sslmode');
      connectionString = parsed.toString();
    } catch {
      connectionString = rawUrl;
    }
    ssl = { rejectUnauthorized: false };
  } else if (!hasSslMode && (!isLocalHost || process.env.PGSSL === 'true')) {
    ssl = { rejectUnauthorized: false };
  }

  return {
    connectionString,
    ...(ssl !== undefined ? { ssl } : {}),
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
  };
}

if (!isPostgres) {
  console.log('\n' + '='.repeat(64));
  console.log('  ⚡ RUNNING IN LOCAL MEMORY MODE (NO EXTERNAL DB REQUIRED)');
  console.log('  • Accounts, OTP verification, sessions & feedback work locally.');
  console.log('  • Data resides in process memory for this session.');
  console.log('  • To use persistent Neon PostgreSQL, define DATABASE_URL in .env');
  console.log('='.repeat(64) + '\n');
} else {
  const { Pool } = pg;

  function createPool() {
    const newPool = new Pool(buildPoolConfig(databaseUrl));

    newPool.on('error', (err) => {
      console.error('[POSTGRES DB ERROR] Unexpected pool client error:', err.message);
      isConnected = false;
      scheduleReconnect();
    });

    newPool.on('connect', () => {
      isConnected = true;
    });

    return newPool;
  }

  pool = createPool();

  function scheduleReconnect() {
    if (reconnectTimer) return;
    console.log('[POSTGRES DB] Scheduling automatic PostgreSQL reconnect...');
    reconnectTimer = setTimeout(async () => {
      reconnectTimer = null;
      try {
        if (pool) {
          await pool.end().catch(() => {});
        }
        pool = createPool();
        await checkConnection(3, 2000);
        console.log('[POSTGRES DB] Successfully re-established PostgreSQL connection.');
      } catch (e) {
        console.warn('[POSTGRES DB] Reconnect attempt failed, will retry:', e.message);
        scheduleReconnect();
      }
    }, 5000);
  }
}

/**
 * Health check & re-monitoring for Database (PostgreSQL or Local Memory)
 */
export async function checkConnection(maxRetries = 5, delayMs = 2000) {
  if (!isPostgres) {
    return memoryDb.checkConnection(maxRetries, delayMs);
  }

  const label = isNeonHost ? 'Neon PostgreSQL' : 'PostgreSQL';
  let attempt = 0;
  while (attempt < maxRetries) {
    attempt++;
    try {
      const client = await pool.connect();
      const res = await client.query('SELECT NOW() as server_time, current_database() as db');
      client.release();
      isConnected = true;
      console.log(`  ✓ ${label} Connected: ${res.rows[0].db} (Time: ${res.rows[0].server_time})`);
      return true;
    } catch (err) {
      console.warn(`  [POSTGRES DB] Connection attempt ${attempt}/${maxRetries} failed: ${err.message}`);
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }
  throw new Error(`Failed to connect to ${label} after ${maxRetries} attempts.`);
}

/**
 * Universal Database Query Adapter
 * In Postgres mode: Translates ? placeholders to $1, $2 and handles transient retries.
 * In Memory mode: Dispatches to memoryDb.query()
 */
export async function query(text, params = []) {
  if (!isPostgres) {
    return memoryDb.query(text, params);
  }

  let paramIndex = 1;
  const pgText = text.replace(/\?/g, () => `$${paramIndex++}`);

  let retries = 2;
  while (retries >= 0) {
    try {
      const res = await pool.query(pgText, params);
      return {
        rows: res?.rows || [],
        rowCount: res?.rowCount || 0,
      };
    } catch (err) {
      const isConnError =
        err.code === '57P01' ||
        err.code === '57P02' ||
        err.code === '57P03' ||
        err.code === 'ECONNRESET' ||
        err.code === 'EPIPE' ||
        err.code === 'ETIMEDOUT' ||
        err.message?.includes('Connection terminated') ||
        err.message?.includes('timeout');

      if (isConnError && retries > 0) {
        console.warn(`[POSTGRES DB] Transient connection error (${err.message}). Retrying query...`);
        retries--;
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      throw err;
    }
  }
}

export const isPostgresMode = () => isPostgres;
export const isNeonMode = () => isNeonHost;
export default { query, checkConnection, isPostgresMode, isNeonMode };
