'use strict';

const { randomUUID } = require('crypto');
const logger = require('../lib/logger');

module.exports = function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();
  req.id = req.headers['x-request-id'] || randomUUID();
  res.setHeader('X-Request-Id', req.id);

  res.on('finish', () => {
    const durationMs = Number((process.hrtime.bigint() - start) / 1_000_000n);
    logger.info('http.request', {
      reqId: req.id,
      method: req.method,
      path: req.originalUrl,
      status: res.statusCode,
      durationMs,
      ua: req.headers['user-agent']
    });
  });

  next();
};
