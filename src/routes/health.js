'use strict';

const express = require('express');
const { ping } = require('../db/pool');
const logger = require('../lib/logger');

const router = express.Router();
const startedAt = Date.now();

router.get('/', async (req, res) => {
  const uptimeMs = Date.now() - startedAt;
  let dbOk = false;
  let dbErr = null;
  try {
    dbOk = await ping();
  } catch (err) {
    dbErr = err.message;
    logger.warn('health.db_ping_failed', { err: err.message });
  }

  const status = dbOk ? 'ok' : 'degraded';
  res.status(dbOk ? 200 : 503).json({
    status,
    uptimeMs,
    checks: {
      db: { ok: dbOk, error: dbErr }
    },
    version: '2.16.0-phase1',
    node: process.version
  });
});

module.exports = router;
