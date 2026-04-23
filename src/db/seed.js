#!/usr/bin/env node
'use strict';

/*
 * Seed CIEConsole from the v2.15.2 HTML's hardcoded arrays.
 * Extracts PCS, GRPS, SCHEDS, REPO, LOGS, CLOG via VM sandbox and inserts
 * them into the database in a single transaction. Re-runnable: wipes the
 * relevant tables first (FK cascades handle children).
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { sql, getPool, closePool } = require('./pool');
const logger = require('../lib/logger');

const HTML_CANDIDATES = [
  path.join(__dirname, '..', '..', 'public', 'app.html'),
  path.join(__dirname, '..', '..', 'CIE_Console_v2_15_2(1).html'),
  path.join(__dirname, '..', '..', 'CIE_Console_v2_15_2.html')
];

function locateHtml() {
  for (const p of HTML_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Cannot find v2.15.2 HTML. Expected one of:\n  ' + HTML_CANDIDATES.join('\n  '));
}

function extractArrays(htmlPath) {
  const source = fs.readFileSync(htmlPath, 'utf8');
  const names = ['PCS', 'GRPS', 'SCHEDS', 'REPO', 'LOGS', 'CLOG'];
  const chunks = [];
  for (const name of names) {
    const re = new RegExp(`\\bvar\\s+${name}\\s*=\\s*\\[[\\s\\S]*?\\n\\];`);
    const match = source.match(re);
    if (!match) throw new Error(`Could not locate ${name} in ${htmlPath}`);
    chunks.push(match[0]);
  }
  const sandbox = {};
  vm.runInNewContext(chunks.join('\n') + '\nthis.__out = {PCS, GRPS, SCHEDS, REPO, LOGS, CLOG};', sandbox);
  return sandbox.__out;
}

/* ---------- Parsers ---------- */

function sizeToBytes(s) {
  if (s === undefined || s === null) return null;
  const str = String(s).trim();
  if (!str || str === '—' || str === '-') return null;
  const m = str.match(/^([\d.]+)\s*(B|KB|MB|GB|TB)$/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  const mult = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 }[m[2].toUpperCase()];
  return Math.round(n * mult);
}

function sizeToMB(s) {
  const b = sizeToBytes(s);
  return b === null ? null : Math.round((b / (1024 * 1024)) * 100) / 100;
}

function hmsToTodayUtc(hhmmss) {
  if (!hhmmss) return null;
  const parts = hhmmss.split(':').map(Number);
  if (parts.some(isNaN)) return null;
  const [h, m = 0, s = 0] = parts;
  const d = new Date();
  d.setHours(h, m, s, 0);
  return d;
}

function parseChangelogTs(ts) {
  if (!ts) return null;
  // "2026-04-23 15:30" — treat as local time
  const d = new Date(ts.replace(' ', 'T'));
  return isNaN(d.getTime()) ? null : d;
}

function parseDateYmd(s) {
  if (!s) return null;
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

// Best-effort conversion of a human-readable schedule label to a timestamp.
function parseScheduleWhen(label) {
  const now = new Date();
  const tonightMatch = /Tonight\s+(\d{1,2}):(\d{2})/i.exec(label);
  if (tonightMatch) {
    const d = new Date(now);
    d.setHours(+tonightMatch[1], +tonightMatch[2], 0, 0);
    if (d <= now) d.setDate(d.getDate() + 1);
    return d;
  }
  const dowMatch = /(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(\d{1,2}):(\d{2})/i.exec(label);
  if (dowMatch) {
    const days = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const target = days[dowMatch[1][0].toUpperCase() + dowMatch[1].slice(1, 3).toLowerCase()];
    const d = new Date(now);
    d.setHours(+dowMatch[2], +dowMatch[3], 0, 0);
    let delta = (target - d.getDay() + 7) % 7;
    if (delta === 0 && d <= now) delta = 7;
    d.setDate(d.getDate() + delta);
    return d;
  }
  // Fallback: tomorrow 02:00
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(2, 0, 0, 0);
  return d;
}

function coerceSha256(h) {
  if (!h) return null;
  return /^[0-9a-f]{64}$/i.test(h) ? h.toLowerCase() : null;
}

/* ---------- Insert helpers ---------- */

async function truncateAll(tx) {
  // Order respects FKs; cascades handle the children.
  const tables = [
    'dbo.GroupMembers',
    'dbo.InstalledApps',
    'dbo.Schedules',
    'dbo.ActivityLog',
    'dbo.Changelog',
    'dbo.Packages',
    'dbo.Groups',
    'dbo.Assets'
  ];
  for (const t of tables) {
    await new sql.Request(tx).query(`DELETE FROM ${t};`);
  }
}

async function insertAssets(tx, pcs) {
  for (const pc of pcs) {
    const r = new sql.Request(tx);
    r.input('Id', sql.NVarChar(64), pc.id);
    r.input('Hostname', sql.NVarChar(128), pc.id);
    r.input('OS', sql.NVarChar(128), pc.os || null);
    r.input('IPAddress', sql.NVarChar(45), pc.ip || null);
    r.input('LastUser', sql.NVarChar(128), pc.u || null);
    r.input('Status', sql.NVarChar(16), pc.st || 'offline');
    r.input('LastScan', sql.DateTime2, hmsToTodayUtc(pc.sc));
    r.input('InvStatus', sql.NVarChar(32), pc.invSt || null);
    r.input('Make', sql.NVarChar(64), pc.mk || null);
    r.input('Model', sql.NVarChar(128), pc.mdl || null);
    r.input('SerialNumber', sql.NVarChar(64), pc.sn || null);
    r.input('Processor', sql.NVarChar(256), pc.proc || null);
    r.input('CPUCount', sql.Int, Number.isFinite(pc.cpuN) ? pc.cpuN : null);
    r.input('CoreCount', sql.Int, Number.isFinite(pc.cores) ? pc.cores : null);
    r.input('RAMGB', sql.Int, Number.isFinite(pc.ramGB) ? Math.round(pc.ramGB) : null);
    r.input('OSVersion', sql.NVarChar(64), pc.ov || null);
    r.input('Lab', sql.NVarChar(64), pc.lab || null);
    r.input('LabLocation', sql.NVarChar(64), pc.labLoc || null);
    r.input('AssetTag', sql.NVarChar(64), pc.atag || null);
    r.input('TagColor', sql.NVarChar(32), pc.tcol || null);
    r.input('SecurityID', sql.NVarChar(64), pc.secid || null);
    r.input('Supplier', sql.NVarChar(128), pc.supp || null);
    r.input('SystemClass', sql.NVarChar(64), pc.sysc || null);
    r.input('Tier', sql.NVarChar(16), pc.tier || null);
    await r.query(`
      INSERT INTO dbo.Assets
        (Id, Hostname, OS, IPAddress, LastUser, Status, LastScan, InvStatus,
         Make, Model, SerialNumber, Processor, CPUCount, CoreCount, RAMGB, OSVersion,
         Lab, LabLocation, AssetTag, TagColor, SecurityID, Supplier, SystemClass, Tier)
      VALUES
        (@Id, @Hostname, @OS, @IPAddress, @LastUser, @Status, @LastScan, @InvStatus,
         @Make, @Model, @SerialNumber, @Processor, @CPUCount, @CoreCount, @RAMGB, @OSVersion,
         @Lab, @LabLocation, @AssetTag, @TagColor, @SecurityID, @Supplier, @SystemClass, @Tier);
    `);

    for (const app of (pc.apps || [])) {
      const ar = new sql.Request(tx);
      ar.input('AssetId', sql.NVarChar(64), pc.id);
      ar.input('Name', sql.NVarChar(256), app.n);
      ar.input('Version', sql.NVarChar(64), app.v || null);
      ar.input('Publisher', sql.NVarChar(128), app.p || null);
      ar.input('InstallDate', sql.Date, null);
      ar.input('SizeMB', sql.Decimal(10, 2), sizeToMB(app.s));
      await ar.query(`
        INSERT INTO dbo.InstalledApps (AssetId, Name, Version, Publisher, InstallDate, SizeMB)
        VALUES (@AssetId, @Name, @Version, @Publisher, @InstallDate, @SizeMB);
      `);
    }
  }
}

async function insertGroups(tx, grps) {
  const idByName = new Map();
  for (const g of grps) {
    const r = new sql.Request(tx);
    r.input('Name', sql.NVarChar(128), g.n);
    r.input('Description', sql.NVarChar(512), g.d || null);
    r.input('Color', sql.NVarChar(16), g.c || '#64748b');
    r.input('Type', sql.NVarChar(16), g.t === 'rule' ? 'rule' : 'manual');
    r.input('Rule', sql.NVarChar(512), g.r || null);
    const res = await r.query(`
      INSERT INTO dbo.Groups (Name, Description, Color, Type, Rule)
      OUTPUT inserted.Id
      VALUES (@Name, @Description, @Color, @Type, @Rule);
    `);
    const gid = res.recordset[0].Id;
    idByName.set(g.n, gid);

    // Only persist members for manual groups; rule groups resolve dynamically.
    if (g.t !== 'rule' && Array.isArray(g.p)) {
      for (const assetId of g.p) {
        const mr = new sql.Request(tx);
        mr.input('GroupId', sql.Int, gid);
        mr.input('AssetId', sql.NVarChar(64), assetId);
        try {
          await mr.query(`
            IF EXISTS (SELECT 1 FROM dbo.Assets WHERE Id = @AssetId)
              INSERT INTO dbo.GroupMembers (GroupId, AssetId) VALUES (@GroupId, @AssetId);
          `);
        } catch (err) {
          logger.warn('seed.group_member_skipped', { group: g.n, assetId, err: err.message });
        }
      }
    }
  }
  return idByName;
}

async function insertPackages(tx, repo) {
  const idByNameVer = new Map();
  for (const p of repo) {
    const r = new sql.Request(tx);
    r.input('Name', sql.NVarChar(256), p.n);
    r.input('Version', sql.NVarChar(64), p.v);
    r.input('Vendor', sql.NVarChar(128), p.ve || null);
    r.input('Category', sql.NVarChar(64), p.cat || null);
    r.input('SizeBytes', sql.BigInt, sizeToBytes(p.s));
    r.input('SHA256', sql.Char(64), coerceSha256(p.h));
    r.input('Signed', sql.Bit, p.sg ? 1 : 0);
    r.input('Description', sql.NVarChar(512), p.desc || null);
    r.input('Status', sql.NVarChar(16), p.status || null);
    r.input('OldVersion', sql.NVarChar(64), p.oldv || null);
    r.input('LastDeployed', sql.DateTime2, parseDateYmd(p.ld));
    const res = await r.query(`
      INSERT INTO dbo.Packages
        (Name, Version, Vendor, Category, SizeBytes, SHA256, Signed, Description, Status, OldVersion, LastDeployed)
      OUTPUT inserted.Id
      VALUES
        (@Name, @Version, @Vendor, @Category, @SizeBytes, @SHA256, @Signed, @Description, @Status, @OldVersion, @LastDeployed);
    `);
    idByNameVer.set(`${p.n}|${p.v}`, res.recordset[0].Id);
  }
  return idByNameVer;
}

async function insertSchedules(tx, scheds, pkgIdByNameVer) {
  for (const s of scheds) {
    const r = new sql.Request(tx);
    r.input('Name', sql.NVarChar(128), s.n);
    // Match on name prefix where possible; otherwise null.
    let pkgId = null;
    for (const [key, id] of pkgIdByNameVer.entries()) {
      if (key.split('|')[0] === s.n) { pkgId = id; break; }
    }
    r.input('PackageId', sql.Int, pkgId);
    r.input('TargetGroup', sql.NVarChar(128), s.tg);
    r.input('NextRun', sql.DateTime2, parseScheduleWhen(s.t));
    r.input('Repeat', sql.NVarChar(32), s.rp);
    r.input('Status', sql.NVarChar(16), 'pending');
    r.input('CreatedBy', sql.NVarChar(128), 'seed');
    await r.query(`
      INSERT INTO dbo.Schedules (Name, PackageId, TargetGroup, NextRun, [Repeat], Status, CreatedBy)
      VALUES (@Name, @PackageId, @TargetGroup, @NextRun, @Repeat, @Status, @CreatedBy);
    `);
  }
}

async function insertLogs(tx, logs) {
  for (const l of logs) {
    const r = new sql.Request(tx);
    r.input('Timestamp', sql.DateTime2, hmsToTodayUtc(l.ts) || new Date());
    r.input('Level', sql.NVarChar(8), l.lv || 'info');
    r.input('Category', sql.NVarChar(32), l.cat || 'general');
    r.input('Host', sql.NVarChar(64), l.host || null);
    r.input('Code', sql.NVarChar(32), l.code || null);
    r.input('Message', sql.NVarChar(1024), (l.m || '').slice(0, 1024));
    r.input('User', sql.NVarChar(128), null);
    await r.query(`
      INSERT INTO dbo.ActivityLog (Timestamp, Level, Category, Host, Code, Message, [User])
      VALUES (@Timestamp, @Level, @Category, @Host, @Code, @Message, @User);
    `);
  }
}

async function insertChangelog(tx, clog) {
  for (const c of clog) {
    const r = new sql.Request(tx);
    r.input('Version', sql.NVarChar(16), c.ver || null);
    r.input('Timestamp', sql.DateTime2, parseChangelogTs(c.ts) || new Date());
    r.input('Who', sql.NVarChar(128), c.who || 'System');
    r.input('Type', sql.NVarChar(16), c.type || 'system');
    r.input('Message', sql.NVarChar(512), (c.msg || '').slice(0, 512));
    r.input('Detail', sql.NVarChar(sql.MAX), c.detail || null);
    r.input('CanRollback', sql.Bit, c.rb ? 1 : 0);
    await r.query(`
      INSERT INTO dbo.Changelog (Version, Timestamp, Who, Type, Message, Detail, CanRollback)
      VALUES (@Version, @Timestamp, @Who, @Type, @Message, @Detail, @CanRollback);
    `);
  }
}

/* ---------- Main ---------- */

async function main() {
  const htmlPath = locateHtml();
  logger.info('seed.start', { htmlPath });
  const data = extractArrays(htmlPath);
  logger.info('seed.extracted', {
    assets: data.PCS.length,
    groups: data.GRPS.length,
    packages: data.REPO.length,
    schedules: data.SCHEDS.length,
    logs: data.LOGS.length,
    changelog: data.CLOG.length
  });

  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
  try {
    await truncateAll(tx);
    await insertAssets(tx, data.PCS);
    await insertGroups(tx, data.GRPS);
    const pkgIds = await insertPackages(tx, data.REPO);
    await insertSchedules(tx, data.SCHEDS, pkgIds);
    await insertLogs(tx, data.LOGS);
    await insertChangelog(tx, data.CLOG);
    await tx.commit();
    logger.info('seed.complete');
  } catch (err) {
    await tx.rollback().catch(() => {});
    logger.error('seed.failed', { err: err.message, stack: err.stack });
    throw err;
  }
}

if (require.main === module) {
  main()
    .then(() => closePool())
    .then(() => process.exit(0))
    .catch((err) => {
      // eslint-disable-next-line no-console
      console.error(err);
      closePool().finally(() => process.exit(1));
    });
}

module.exports = { extractArrays, sizeToBytes, sizeToMB, parseScheduleWhen };
