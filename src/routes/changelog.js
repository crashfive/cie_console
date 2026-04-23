'use strict';

const express = require('express');
const { sql, getPool } = require('../db/pool');
const bus = require('../lib/eventBus');
const { HttpError } = require('../middleware/errorHandler');

const router = express.Router();

// GET /api/changelog
router.get('/', async (req, res, next) => {
  try {
    const pool = await getPool();
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 2000);
    const r = pool.request().input('limit', sql.Int, limit);
    const result = await r.query(`
      SELECT TOP (@limit) Id, Version, Timestamp, Who, Type, Message, Detail, CanRollback
      FROM dbo.Changelog
      ORDER BY Timestamp DESC, Id DESC;`);
    res.json({ entries: result.recordset, limit });
  } catch (err) { next(err); }
});

// POST /api/changelog/:id/rollback — Phase 1: log intent, no action.
router.post('/:id/rollback', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) throw new HttpError(400, 'BAD_ID', 'Changelog id must be integer');

    const pool = await getPool();
    const lookup = await pool.request().input('id', sql.Int, id)
      .query('SELECT Id, Message, CanRollback FROM dbo.Changelog WHERE Id = @id');
    if (!lookup.recordset.length) throw new HttpError(404, 'ENTRY_NOT_FOUND', `Changelog entry ${id} not found`);
    const entry = lookup.recordset[0];
    if (!entry.CanRollback) throw new HttpError(400, 'NOT_ROLLBACKABLE', 'Entry is not rollbackable');

    const who = req.user?.name || 'anonymous';
    const lr = pool.request();
    lr.input('Level', sql.NVarChar(8), 'info');
    lr.input('Category', sql.NVarChar(32), 'rollback');
    lr.input('Message', sql.NVarChar(1024), `Rollback intent for entry ${id}: ${entry.Message} (Phase 1 no-op)`);
    lr.input('User', sql.NVarChar(128), who);
    const out = await lr.query(`
      INSERT INTO dbo.ActivityLog (Level, Category, Message, [User])
      OUTPUT inserted.Id, inserted.Timestamp, inserted.Level, inserted.Category, inserted.Message, inserted.[User] AS [User]
      VALUES (@Level, @Category, @Message, @User);
    `);
    bus.emit(bus.events.LOG_NEW, out.recordset[0]);

    res.status(202).json({ accepted: true, note: 'Phase 1 no-op' });
  } catch (err) { next(err); }
});

module.exports = router;
