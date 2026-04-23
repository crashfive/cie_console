#!/usr/bin/env node
'use strict';

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const MSSQLStore = require('connect-mssql-v2');

const config = require('./config');
const logger = require('./src/lib/logger');
const requestLogger = require('./src/middleware/requestLogger');
const { notFound, errorHandler } = require('./src/middleware/errorHandler');
const { getPool, closePool, sql } = require('./src/db/pool');

const assetsRouter = require('./src/routes/assets');
const groupsRouter = require('./src/routes/groups');
const packagesRouter = require('./src/routes/packages');
const schedulesRouter = require('./src/routes/schedules');
const logsRouter = require('./src/routes/logs');
const changelogRouter = require('./src/routes/changelog');
const healthRouter = require('./src/routes/health');
const eventsRouter = require('./src/routes/events');

const app = express();
app.set('trust proxy', 'loopback');
app.disable('x-powered-by');

/* ---------- Security ---------- */
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],   // single-file HTML inlines scripts
      styleSrc:  ["'self'", "'unsafe-inline'"],
      imgSrc:    ["'self'", 'data:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"]
    }
  },
  crossOriginEmbedderPolicy: false
}));

/* ---------- Body parsing ---------- */
app.use(express.json({ limit: '256kb' }));
app.use(express.urlencoded({ extended: false, limit: '256kb' }));

/* ---------- Session (DB-backed) ---------- */
const mssqlStoreOptions = {
  server: config.db.instance ? `${config.db.server}\\${config.db.instance}` : config.db.server,
  database: config.db.database,
  options: {
    encrypt: config.db.options.encrypt,
    trustServerCertificate: config.db.options.trustServerCertificate,
    trustedConnection: config.db.options.trustedConnection
  },
  table: 'Sessions',
  autoRemove: true,
  autoRemoveInterval: 60 * 60 * 1000
};
if (!config.db.options.trustedConnection) {
  mssqlStoreOptions.user = config.db.user;
  mssqlStoreOptions.password = config.db.password;
}

app.use(session({
  store: new MSSQLStore(mssqlStoreOptions),
  name: config.session.cookieName,
  secret: config.session.secret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.session.cookieSecure,
    maxAge: config.session.maxAgeMs,
    path: config.basePath || '/'
  }
}));

/* ---------- Request logging ---------- */
app.use(requestLogger);

/* ---------- Routes (under basePath) ---------- */
const base = express.Router();
base.use('/api/health', healthRouter);
base.use('/api/assets', assetsRouter);
base.use('/api/groups', groupsRouter);
base.use('/api/packages', packagesRouter);
base.use('/api/schedules', schedulesRouter);
base.use('/api/logs', logsRouter);
base.use('/api/changelog', changelogRouter);
base.use('/events', eventsRouter);

base.get('/', (req, res) => res.sendFile(path.join(config.paths.public, 'app.html')));
base.use(express.static(config.paths.public, { index: 'app.html', fallthrough: true }));

app.use(config.basePath, base);
// Also mount at root for environments without an IIS prefix.
app.use('/', base);

app.use(notFound);
app.use(errorHandler);

/* ---------- Boot ---------- */
async function start() {
  try {
    await getPool(); // warm pool + fail fast if DB is unreachable
  } catch (err) {
    logger.error('boot.db_unreachable', { err: err.message });
    process.exit(1);
  }

  const server = app.listen(config.port, config.bindHost, () => {
    logger.info('boot.listening', {
      host: config.bindHost,
      port: config.port,
      basePath: config.basePath,
      env: config.env,
      node: process.version
    });
  });

  const shutdown = async (signal) => {
    logger.info('shutdown.begin', { signal });
    server.close(async () => {
      await closePool();
      logger.info('shutdown.complete');
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('uncaughtException', (err) => logger.error('uncaught', { err: err.message, stack: err.stack }));
  process.on('unhandledRejection', (reason) => logger.error('unhandled', { reason: String(reason) }));
}

if (require.main === module) {
  start();
}

// Explicit re-export so sql is available to anyone importing server.
module.exports = { app, sql };
