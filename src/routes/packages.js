'use strict';

const express = require('express');
const { sql, getPool } = require('../db/pool');
const bus = require('../lib/eventBus');

const router = express.Router();

// GET /api/packages?status=&category=&search=
router.get('/', async (req, res, next) => {
  try {
    const pool = await getPool();
    const r = pool.request();
    const where = [];
    if (req.query.status)   { where.push('Status = @status');     r.input('status', sql.NVarChar(16), String(req.query.status)); }
    if (req.query.category) { where.push('Category = @category'); r.input('category', sql.NVarChar(64), String(req.query.category)); }
    if (req.query.search) {
      where.push('(Name LIKE @search OR Vendor LIKE @search)');
      r.input('search', sql.NVarChar(256), `%${req.query.search}%`);
    }
    const result = await r.query(`
      SELECT * FROM dbo.Packages
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY Name, Version;`);
    res.json({ packages: result.recordset });
  } catch (err) { next(err); }
});

// POST /api/packages/scan — Phase 1 no-op with log + SSE echo.
// Phase 4 scans \\SRV-01\AppRepo and upserts packages.
router.post('/scan', async (req, res, next) => {
  try {
    const pool = await getPool();
    const lr = pool.request();
    lr.input('Level', sql.NVarChar(8), 'info');
    lr.input('Category', sql.NVarChar(32), 'repo');
    lr.input('Message', sql.NVarChar(1024), 'Repo scan requested — Phase 1 stub, no filesystem access');
    const out = await lr.query(`
      INSERT INTO dbo.ActivityLog (Level, Category, Message)
      OUTPUT inserted.Id, inserted.Timestamp, inserted.Level, inserted.Category, inserted.Message
      VALUES (@Level, @Category, @Message);
    `);
    bus.emit(bus.events.LOG_NEW, out.recordset[0]);
    res.status(202).json({ accepted: true, note: 'Phase 1 stub' });
  } catch (err) { next(err); }
});

module.exports = router;
