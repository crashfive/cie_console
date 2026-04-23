'use strict';

const express = require('express');
const { sql, getPool } = require('../db/pool');
const { HttpError } = require('../middleware/errorHandler');

const router = express.Router();

// GET /api/logs?level=&category=&host=&code=&since=&limit=
router.get('/', async (req, res, next) => {
  try {
    const pool = await getPool();
    const r = pool.request();
    const where = [];
    if (req.query.level)    { where.push('Level = @level');       r.input('level', sql.NVarChar(8), String(req.query.level)); }
    if (req.query.category) { where.push('Category = @category'); r.input('category', sql.NVarChar(32), String(req.query.category)); }
    if (req.query.host)     { where.push('Host = @host');         r.input('host', sql.NVarChar(64), String(req.query.host)); }
    if (req.query.code)     { where.push('Code = @code');         r.input('code', sql.NVarChar(32), String(req.query.code)); }
    if (req.query.since) {
      const since = new Date(String(req.query.since));
      if (isNaN(since.getTime())) throw new HttpError(400, 'BAD_SINCE', 'since must be ISO datetime');
      where.push('Timestamp >= @since');
      r.input('since', sql.DateTime2, since);
    }

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 500, 1), 5000);
    r.input('limit', sql.Int, limit);

    const result = await r.query(`
      SELECT TOP (@limit) Id, Timestamp, Level, Category, Host, Code, Message, [User] AS [User]
      FROM dbo.ActivityLog
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY Timestamp DESC, Id DESC;`);
    res.json({ logs: result.recordset, limit });
  } catch (err) { next(err); }
});

module.exports = router;
