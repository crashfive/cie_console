'use strict';

const sql = require('mssql');
const config = require('../../config');
const logger = require('../lib/logger');

let poolPromise = null;

function buildMssqlConfig() {
  const { db } = config;
  const server = db.instance ? `${db.server}\\${db.instance}` : db.server;
  const cfg = {
    server,
    database: db.database,
    pool: db.pool,
    options: {
      encrypt: db.options.encrypt,
      trustServerCertificate: db.options.trustServerCertificate,
      enableArithAbort: db.options.enableArithAbort,
      appName: 'CIEConsole'
    }
  };
  if (db.options.trustedConnection) {
    cfg.options.trustedConnection = true;
    cfg.driver = 'msnodesqlv8';
  } else {
    cfg.user = db.user;
    cfg.password = db.password;
  }
  return cfg;
}

function getPool() {
  if (!poolPromise) {
    const mssqlConfig = buildMssqlConfig();
    logger.info('db.pool.connecting', { server: mssqlConfig.server, database: mssqlConfig.database });
    poolPromise = new sql.ConnectionPool(mssqlConfig)
      .connect()
      .then((pool) => {
        pool.on('error', (err) => logger.error('db.pool.error', { err: err.message }));
        logger.info('db.pool.connected');
        return pool;
      })
      .catch((err) => {
        poolPromise = null;
        logger.error('db.pool.connect_failed', { err: err.message });
        throw err;
      });
  }
  return poolPromise;
}

async function closePool() {
  if (!poolPromise) return;
  try {
    const pool = await poolPromise;
    await pool.close();
    logger.info('db.pool.closed');
  } catch (err) {
    logger.warn('db.pool.close_failed', { err: err.message });
  } finally {
    poolPromise = null;
  }
}

async function ping() {
  const pool = await getPool();
  const result = await pool.request().query('SELECT 1 AS ok');
  return result.recordset[0].ok === 1;
}

module.exports = { sql, getPool, closePool, ping };
