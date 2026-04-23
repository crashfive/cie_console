'use strict';

const express = require('express');
const { sql, getPool } = require('../db/pool');
const bus = require('../lib/eventBus');
const { HttpError } = require('../middleware/errorHandler');

const router = express.Router();
const REPEATS = new Set(['One-time', 'Daily', 'Weekly', 'Monthly']);

// GET /api/schedules
router.get('/', async (req, res, next) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT s.Id, s.Name, s.PackageId, p.Name AS PackageName, p.Version AS PackageVersion,
             s.TargetGroup, s.NextRun, s.[Repeat] AS [Repeat], s.Status, s.CreatedBy, s.CreatedAt
      FROM dbo.Schedules s
      LEFT JOIN dbo.Packages p ON p.Id = s.PackageId
      ORDER BY s.NextRun ASC;`);
    res.json({ schedules: result.recordset });
  } catch (err) { next(err); }
});

// POST /api/schedules
router.post('/', async (req, res, next) => {
  try {
    const { name, packageId, targetGroup, nextRun, repeat } = req.body || {};
    if (!name || typeof name !== 'string') throw new HttpError(400, 'BAD_NAME', 'Name required');
    if (!targetGroup || typeof targetGroup !== 'string') throw new HttpError(400, 'BAD_TARGET', 'Target group required');
    if (!REPEATS.has(repeat)) throw new HttpError(400, 'BAD_REPEAT', `Repeat must be one of: ${[...REPEATS].join(', ')}`);
    const when = new Date(nextRun);
    if (!(when instanceof Date) || isNaN(when.getTime())) throw new HttpError(400, 'BAD_NEXTRUN', 'nextRun must be ISO datetime');

    const pool = await getPool();
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const ins = new sql.Request(tx);
      ins.input('Name', sql.NVarChar(128), name);
      ins.input('PackageId', sql.Int, packageId ?? null);
      ins.input('TargetGroup', sql.NVarChar(128), targetGroup);
      ins.input('NextRun', sql.DateTime2, when);
      ins.input('Repeat', sql.NVarChar(32), repeat);
      ins.input('CreatedBy', sql.NVarChar(128), req.user?.name || 'anonymous');
      const r = await ins.query(`
        INSERT INTO dbo.Schedules (Name, PackageId, TargetGroup, NextRun, [Repeat], CreatedBy)
        OUTPUT inserted.Id
        VALUES (@Name, @PackageId, @TargetGroup, @NextRun, @Repeat, @CreatedBy);
      `);
      const id = r.recordset[0].Id;

      await writeChangelogAndLog(tx, {
        who: req.user?.name || 'anonymous',
        type: 'schedule',
        message: `Scheduled: ${name} → ${targetGroup}`,
        detail: `Next run ${when.toISOString()} (${repeat})`,
        logMessage: `Schedule created: ${name}`
      });
      await tx.commit();
      res.status(201).json({ id });
    } catch (err) { await tx.rollback().catch(() => {}); throw err; }
  } catch (err) { next(err); }
});

// DELETE /api/schedules/:id
router.delete('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) throw new HttpError(400, 'BAD_ID', 'Schedule id must be integer');

    const pool = await getPool();
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const lookup = await new sql.Request(tx).input('Id', sql.Int, id)
        .query('SELECT Name FROM dbo.Schedules WHERE Id = @Id;');
      if (!lookup.recordset.length) throw new HttpError(404, 'SCHEDULE_NOT_FOUND', `Schedule ${id} not found`);
      const name = lookup.recordset[0].Name;

      await new sql.Request(tx).input('Id', sql.Int, id).query('DELETE FROM dbo.Schedules WHERE Id = @Id;');
      await writeChangelogAndLog(tx, {
        who: req.user?.name || 'anonymous',
        type: 'schedule',
        message: `Cancelled schedule: ${name}`,
        detail: null,
        logMessage: `Schedule cancelled: ${name}`
      });
      await tx.commit();
      res.status(204).end();
    } catch (err) { await tx.rollback().catch(() => {}); throw err; }
  } catch (err) { next(err); }
});

async function writeChangelogAndLog(tx, { who, type, message, detail, logMessage }) {
  const cr = new sql.Request(tx);
  cr.input('Who', sql.NVarChar(128), who);
  cr.input('Type', sql.NVarChar(16), type);
  cr.input('Message', sql.NVarChar(512), message);
  cr.input('Detail', sql.NVarChar(sql.MAX), detail);
  await cr.query(`
    INSERT INTO dbo.Changelog (Who, Type, Message, Detail, CanRollback)
    VALUES (@Who, @Type, @Message, @Detail, 0);
  `);

  const lr = new sql.Request(tx);
  lr.input('Level', sql.NVarChar(8), 'ok');
  lr.input('Category', sql.NVarChar(32), type);
  lr.input('Message', sql.NVarChar(1024), logMessage);
  lr.input('User', sql.NVarChar(128), who);
  const out = await lr.query(`
    INSERT INTO dbo.ActivityLog (Level, Category, Message, [User])
    OUTPUT inserted.Id, inserted.Timestamp, inserted.Level, inserted.Category, inserted.Message, inserted.[User] AS [User]
    VALUES (@Level, @Category, @Message, @User);
  `);
  bus.emit(bus.events.LOG_NEW, out.recordset[0]);
}

module.exports = router;
