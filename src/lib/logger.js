'use strict';

const path = require('path');
const fs = require('fs');
const winston = require('winston');
const config = require('../../config');

if (!fs.existsSync(config.paths.logs)) {
  fs.mkdirSync(config.paths.logs, { recursive: true });
}

const { combine, timestamp, errors, splat, json, printf, colorize } = winston.format;

const consoleFormat = combine(
  colorize(),
  timestamp({ format: 'YYYY-MM-DD HH:mm:ss.SSS' }),
  printf(({ timestamp: ts, level, message, ...meta }) => {
    const metaStr = Object.keys(meta).length ? ' ' + JSON.stringify(meta) : '';
    return `${ts} [${level}] ${message}${metaStr}`;
  })
);

const fileFormat = combine(
  timestamp(),
  errors({ stack: true }),
  splat(),
  json()
);

const transports = [
  new winston.transports.File({
    filename: path.join(config.paths.logs, 'app.log'),
    level: config.logging.level,
    maxsize: config.logging.maxSizeBytes,
    maxFiles: config.logging.maxFiles,
    tailable: true,
    format: fileFormat
  }),
  new winston.transports.File({
    filename: path.join(config.paths.logs, 'error.log'),
    level: 'error',
    maxsize: config.logging.maxSizeBytes,
    maxFiles: config.logging.maxFiles,
    tailable: true,
    format: fileFormat
  })
];

if (config.env !== 'production') {
  transports.push(new winston.transports.Console({ format: consoleFormat, level: config.logging.level }));
}

const logger = winston.createLogger({
  level: config.logging.level,
  defaultMeta: { app: 'cie-console' },
  transports,
  exitOnError: false
});

module.exports = logger;
