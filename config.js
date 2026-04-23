'use strict';

const path = require('path');

const toBool = (v, def) => (v === undefined ? def : /^(1|true|yes|on)$/i.test(String(v)));
const toInt = (v, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : def;
};

module.exports = {
  env: process.env.NODE_ENV || 'production',
  port: toInt(process.env.PORT, 3000),
  bindHost: process.env.BIND_HOST || '127.0.0.1',
  basePath: process.env.BASE_PATH || '/appmanager',

  paths: {
    root: __dirname,
    public: path.join(__dirname, 'public'),
    logs: path.join(__dirname, 'logs')
  },

  db: {
    server: process.env.DB_SERVER || 'localhost',
    instance: process.env.DB_INSTANCE || 'SQLEXPRESS',
    database: process.env.DB_NAME || 'CIEConsole',
    user: process.env.DB_USER || undefined,
    password: process.env.DB_PASSWORD || undefined,
    options: {
      trustedConnection: toBool(process.env.DB_TRUSTED_CONNECTION, true),
      encrypt: toBool(process.env.DB_ENCRYPT, true),
      trustServerCertificate: toBool(process.env.DB_TRUST_SERVER_CERT, true),
      enableArithAbort: true
    },
    pool: {
      max: toInt(process.env.DB_POOL_MAX, 10),
      min: toInt(process.env.DB_POOL_MIN, 0),
      idleTimeoutMillis: toInt(process.env.DB_POOL_IDLE_MS, 30000)
    }
  },

  session: {
    secret: process.env.SESSION_SECRET || 'phase1-dev-secret-replace-in-phase2',
    cookieName: process.env.SESSION_COOKIE_NAME || 'cie.sid',
    cookieSecure: toBool(process.env.SESSION_COOKIE_SECURE, true),
    maxAgeMs: toInt(process.env.SESSION_MAX_AGE_MS, 8 * 60 * 60 * 1000)
  },

  logging: {
    level: process.env.LOG_LEVEL || 'info',
    maxFiles: toInt(process.env.LOG_MAX_FILES, 14),
    maxSizeBytes: toInt(process.env.LOG_MAX_SIZE_BYTES, 10 * 1024 * 1024)
  },

  sse: {
    heartbeatMs: toInt(process.env.SSE_HEARTBEAT_MS, 25000)
  }
};
