'use strict';

const express = require('express');
const { sql, getPool } = require('../db/pool');
const bus = require('../lib/eventBus');
const { HttpError } = require('../middleware/errorHandler');

const router = express.Router();

// GET /api/groups — list with resolved member counts.
router.get('/', async (req, res, next) => {
  try {
    const pool = await getPool();
    const groups = await pool.request().query(`
      SELECT g.Id, g.Name, g.Description, g.Color, g.Type, g.Rule, g.CreatedAt, g.UpdatedAt,
             (SELECT COUNT(*) FROM dbo.GroupMembers gm WHERE gm.GroupId = g.Id) AS ManualMemberCount
      FROM dbo.Groups g
      ORDER BY g.Name;
    `);
    res.json({ groups: groups.recordset });
  } catch (err) { next(err); }
});

// GET /api/groups/:id
router.get('/:id', async (req, res, next) => {
  try {
    const pool = await getPool();
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) throw new HttpError(400, 'BAD_ID', 'Group id must be integer');

    const group = await pool.request()
      .input('id', sql.Int, id)
      .query('SELECT * FROM dbo.Groups WHERE Id = @id');
    if (!group.recordset.length) throw new HttpError(404, 'GROUP_NOT_FOUND', `Group ${id} not found`);

    const members = await pool.request()
      .input('id', sql.Int, id)
      .query('SELECT AssetId FROM dbo.GroupMembers WHERE GroupId = @id ORDER BY AssetId');

    res.json({ group: group.recordset[0], members: members.recordset.map((m) => m.AssetId) });
  } catch (err) { next(err); }
});

// POST /api/groups
router.post('/', async (req, res, next) => {
  try {
    const { name, description, color, type, rule, members } = req.body || {};
    validateGroup({ name, color, type, rule });

    const pool = await getPool();
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const ins = new sql.Request(tx);
      ins.input('Name', sql.NVarChar(128), name);
      ins.input('Description', sql.NVarChar(512), description || null);
      ins.input('Color', sql.NVarChar(16), color);
      ins.input('Type', sql.NVarChar(16), type);
      ins.input('Rule', sql.NVarChar(512), type === 'rule' ? rule : null);
      const result = await ins.query(`
        INSERT INTO dbo.Groups (Name, Description, Color, Type, Rule)
        OUTPUT inserted.Id
        VALUES (@Name, @Description, @Color, @Type, @Rule);
      `);
      const gid = result.recordset[0].Id;

      if (type === 'manual' && Array.isArray(members)) {
        for (const assetId of members) {
          const mr = new sql.Request(tx);
          mr.input('gid', sql.Int, gid);
          mr.input('aid', sql.NVarChar(64), assetId);
          await mr.query('INSERT INTO dbo.GroupMembers (GroupId, AssetId) VALUES (@gid, @aid);');
        }
      }

      await writeChangelogAndLog(tx, {
        who: req.user?.name || 'anonymous',
        type: 'group',
        message: `Created group: ${name}`,
        detail: type === 'rule' ? `Rule: ${rule}` : `Manual (${(members || []).length} members)`,
        logMessage: `Group created: ${name} (${type})`
      });
      await tx.commit();
      res.status(201).json({ id: gid });
    } catch (err) { await tx.rollback().catch(() => {}); throw err; }
  } catch (err) { next(err); }
});

// PUT /api/groups/:id
router.put('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) throw new HttpError(400, 'BAD_ID', 'Group id must be integer');
    const { name, description, color, type, rule, members } = req.body || {};
    validateGroup({ name, color, type, rule });

    const pool = await getPool();
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const upd = new sql.Request(tx);
      upd.input('Id', sql.Int, id);
      upd.input('Name', sql.NVarChar(128), name);
      upd.input('Description', sql.NVarChar(512), description || null);
      upd.input('Color', sql.NVarChar(16), color);
      upd.input('Type', sql.NVarChar(16), type);
      upd.input('Rule', sql.NVarChar(512), type === 'rule' ? rule : null);
      const r = await upd.query(`
        UPDATE dbo.Groups
          SET Name = @Name, Description = @Description, Color = @Color,
              Type = @Type, Rule = @Rule, UpdatedAt = SYSUTCDATETIME()
          WHERE Id = @Id;
        SELECT @@ROWCOUNT AS n;`);
      if (!r.recordset[0].n) throw new HttpError(404, 'GROUP_NOT_FOUND', `Group ${id} not found`);

      if (type === 'manual' && Array.isArray(members)) {
        await new sql.Request(tx).input('Id', sql.Int, id)
          .query('DELETE FROM dbo.GroupMembers WHERE GroupId = @Id;');
        for (const assetId of members) {
          const mr = new sql.Request(tx);
          mr.input('gid', sql.Int, id);
          mr.input('aid', sql.NVarChar(64), assetId);
          await mr.query('INSERT INTO dbo.GroupMembers (GroupId, AssetId) VALUES (@gid, @aid);');
        }
      } else if (type === 'rule') {
        await new sql.Request(tx).input('Id', sql.Int, id)
          .query('DELETE FROM dbo.GroupMembers WHERE GroupId = @Id;');
      }

      await writeChangelogAndLog(tx, {
        who: req.user?.name || 'anonymous',
        type: 'group',
        message: `Updated group: ${name}`,
        detail: type === 'rule' ? `Rule: ${rule}` : `Manual (${(members || []).length} members)`,
        logMessage: `Group updated: ${name}`
      });
      await tx.commit();
      res.json({ id });
    } catch (err) { await tx.rollback().catch(() => {}); throw err; }
  } catch (err) { next(err); }
});

// DELETE /api/groups/:id
router.delete('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) throw new HttpError(400, 'BAD_ID', 'Group id must be integer');

    const pool = await getPool();
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const lookup = await new sql.Request(tx).input('Id', sql.Int, id)
        .query('SELECT Name FROM dbo.Groups WHERE Id = @Id;');
      if (!lookup.recordset.length) throw new HttpError(404, 'GROUP_NOT_FOUND', `Group ${id} not found`);
      const name = lookup.recordset[0].Name;

      await new sql.Request(tx).input('Id', sql.Int, id).query('DELETE FROM dbo.Groups WHERE Id = @Id;');
      await writeChangelogAndLog(tx, {
        who: req.user?.name || 'anonymous',
        type: 'group',
        message: `Deleted group: ${name}`,
        detail: null,
        logMessage: `Group deleted: ${name}`
      });
      await tx.commit();
      res.status(204).end();
    } catch (err) { await tx.rollback().catch(() => {}); throw err; }
  } catch (err) { next(err); }
});

function validateGroup({ name, color, type, rule }) {
  if (!name || typeof name !== 'string' || name.length > 128) {
    throw new HttpError(400, 'BAD_NAME', 'Name required, max 128 chars');
  }
  if (!color || typeof color !== 'string' || color.length > 16) {
    throw new HttpError(400, 'BAD_COLOR', 'Color required, max 16 chars');
  }
  if (type !== 'rule' && type !== 'manual') {
    throw new HttpError(400, 'BAD_TYPE', 'Type must be rule or manual');
  }
  if (type === 'rule' && (!rule || typeof rule !== 'string')) {
    throw new HttpError(400, 'BAD_RULE', 'Rule required for rule-based groups');
  }
}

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
  const log = await lr.query(`
    INSERT INTO dbo.ActivityLog (Level, Category, Message, [User])
    OUTPUT inserted.Id, inserted.Timestamp, inserted.Level, inserted.Category, inserted.Message, inserted.[User] AS [User]
    VALUES (@Level, @Category, @Message, @User);
  `);
  bus.emit(bus.events.LOG_NEW, log.recordset[0]);
}

module.exports = router;
