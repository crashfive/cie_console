'use strict';

const logger = require('../lib/logger');

class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function notFound(req, res, next) {
  next(new HttpError(404, 'NOT_FOUND', `No route for ${req.method} ${req.originalUrl}`));
}

function errorHandler(err, req, res, _next) {
  const status = err.status || 500;
  const code = err.code || (status >= 500 ? 'INTERNAL' : 'BAD_REQUEST');
  const payload = {
    error: { code, message: err.message || 'Unexpected error' },
    reqId: req.id
  };
  if (err.details) payload.error.details = err.details;

  if (status >= 500) {
    logger.error('http.error', { reqId: req.id, code, status, err: err.message, stack: err.stack });
  } else {
    logger.warn('http.client_error', { reqId: req.id, code, status, err: err.message });
  }

  if (!res.headersSent) res.status(status).json(payload);
}

module.exports = { HttpError, notFound, errorHandler };
