'use strict';

const express = require('express');
const { sql, getPool } = require('../db/pool');
const bus = require('../lib/eventBus');
const { HttpError } = require('../middleware/errorHandler');

const router = express.Router();

// GET /api/assets?status=&os=&search=
router.get('/', async (req, res, next) => {
  try {
    const pool = await getPool();
    const r = pool.request();
    const where = [];
    if (req.query.status) { where.push('Status = @status'); r.input('status', sql.NVarChar(16), String(req.query.status)); }
    if (req.query.os)     { where.push('OS LIKE @os');       r.input('os', sql.NVarChar(128), `%${req.query.os}%`); }
    if (req.query.search) {
      where.push('(Id LIKE @search OR Hostname LIKE @search OR LastUser LIKE @search OR SerialNumber LIKE @search)');
      r.input('search', sql.NVarChar(256), `%${req.query.search}%`);
    }
    const sqlText = `
      SELECT * FROM dbo.Assets
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY Id;`;
    const result = await r.query(sqlText);
    res.json({ assets: result.recordset });
  } catch (err) { next(err); }
});

// GET /api/assets/:id — asset + installed apps
router.get('/:id', async (req, res, next) => {
  try {
    const pool = await getPool();
    const r = pool.request();
    r.input('id', sql.NVarChar(64), req.params.id);
    const asset = await r.query('SELECT * FROM dbo.Assets WHERE Id = @id');
    if (!asset.recordset.length) throw new HttpError(404, 'ASSET_NOT_FOUND', `Asset ${req.params.id} not found`);
    const apps = await pool.request()
      .input('id', sql.NVarChar(64), req.params.id)
      .query('SELECT Id, Name, Version, Publisher, InstallDate, SizeMB, CollectedAt FROM dbo.InstalledApps WHERE AssetId = @id ORDER BY Name, Version');
    res.json({ asset: asset.recordset[0], apps: apps.recordset });
  } catch (err) { next(err); }
});

// POST /api/assets/scan — Phase 1: fake inventory scan via SSE.
// Phase 3 replaces the body with real WinRM dispatch.
router.post('/scan', async (req, res, next) => {
  try {
    const pool = await getPool();
    const assets = await pool.request().query('SELECT TOP 52 Id, Hostname, Status FROM dbo.Assets ORDER BY Id');
    const targets = assets.recordset;
    res.status(202).json({ accepted: true, count: targets.length });

    // Fire-and-forget mock scan.
    (async () => {
      await writeLog(pool, 'info', 'inventory', null, null, `Inventory scan started — ${targets.length} targets (mock, Phase 1)`);
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        bus.emit(bus.events.SCAN_PROGRESS, { index: i, total: targets.length, hostId: t.Id, status: t.Status });
        await sleep(80);
      }
      bus.emit(bus.events.SCAN_COMPLETE, { total: targets.length, ok: targets.length });
      await writeLog(pool, 'ok', 'inventory', null, null, `Scan complete — ${targets.length} targets (mock)`);
    })().catch((err) => {
      req.log?.error?.('scan.mock_failed', { err: err.message });
    });
  } catch (err) { next(err); }
});

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function writeLog(pool, level, category, host, code, message) {
  const r = pool.request();
  r.input('Level', sql.NVarChar(8), level);
  r.input('Category', sql.NVarChar(32), category);
  r.input('Host', sql.NVarChar(64), host);
  r.input('Code', sql.NVarChar(32), code);
  r.input('Message', sql.NVarChar(1024), message);
  await r.query(`
    INSERT INTO dbo.ActivityLog (Level, Category, Host, Code, Message)
    OUTPUT inserted.Id, inserted.Timestamp, inserted.Level, inserted.Category, inserted.Host, inserted.Code, inserted.Message
    VALUES (@Level, @Category, @Host, @Code, @Message);
  `).then((out) => bus.emit(bus.events.LOG_NEW, out.recordset[0]));
}

module.exports = router;
